// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IERC20Minimal {
    function balanceOf(address account) external view returns (uint256);
    function transfer(address to, uint256 value) external returns (bool);
    function transferFrom(address from, address to, uint256 value) external returns (bool);
}

/**
 * @title BridlePolicyVault
 * @notice Self-contained multi-rule ERC-20 spending policy vault for independent EVM chains
 *         (Kinetiq Elysium, Robinhood Chain, Base). Enforces per-rule allowlists, per-tx caps,
 *         UTC-day caps, review thresholds, challenge windows, delayed loosening, and instant vetoes.
 */
contract BridlePolicyVault {
    uint64 public constant MIN_WINDOW_S = 60;
    uint64 public constant MAX_WINDOW_S = 86_400;
    uint64 public constant MAX_EXPIRY_DAYS = 30;
    uint256 public constant MAX_ALLOWLIST = 64;

    enum MandateState {
        Active,
        Revoked
    }

    enum ProposalStatus {
        Waiting,
        Executed,
        Vetoed,
        Cancelled,
        Expired
    }

    struct PendingLimits {
        uint256 perTxCap;
        uint256 dailyCap;
        uint256 reviewThreshold;
        uint64 challengeWindowS;
        uint64 effectiveAt;
        bool exists;
    }

    struct Mandate {
        uint256 id;
        address owner;
        address agent;
        address token;
        uint256 perTxCap;
        uint256 dailyCap;
        uint256 reviewThreshold;
        uint64 challengeWindowS;
        uint64 expiresAt;
        MandateState state;
        uint64 dayIndex;
        uint256 spentToday;
        uint256 balance;
        uint256 held;
        uint64 createdAt;
        PendingLimits pendingLimits;
    }

    struct Proposal {
        uint256 id;
        uint256 mandateId;
        address token;
        uint256 amount;
        address recipient;
        ProposalStatus status;
        uint64 createdAt;
        uint64 executableAt;
    }

    address public admin;
    bool public paused;
    uint256 public nextMandateId = 1;
    uint256 public nextProposalId = 1;

    uint256 private _locked = 1;

    mapping(uint256 => Mandate) private _mandates;
    mapping(uint256 => address[]) private _allowlists;
    mapping(uint256 => mapping(address => bool)) public isAllowedRecipient;
    mapping(uint256 => Proposal) private _proposals;

    event MandateCreated(uint256 indexed id, address indexed owner, address indexed agent, address token);
    event MandateFunded(uint256 indexed id, address indexed sender, uint256 amount);
    event MandateWithdrawn(uint256 indexed id, address indexed owner, uint256 amount);
    event MandateRevoked(uint256 indexed id);
    event LimitsTightened(uint256 indexed id);
    event LimitsLooseningQueued(uint256 indexed id, uint64 effectiveAt);
    event LimitsApplied(uint256 indexed id);
    event PaymentExecuted(uint256 indexed proposalId, uint256 indexed mandateId, address recipient, uint256 amount);
    event PaymentHeld(uint256 indexed proposalId, uint256 indexed mandateId, address recipient, uint256 amount, uint64 executableAt);
    event PaymentVetoed(uint256 indexed proposalId, uint256 indexed mandateId);
    event DeadProposalClosed(uint256 indexed proposalId, ProposalStatus status);
    event Paused(address indexed by);
    event Unpaused(address indexed by);

    modifier nonReentrant() {
        require(_locked == 1, "reentrant");
        _locked = 2;
        _;
        _locked = 1;
    }

    modifier onlyAdmin() {
        require(msg.sender == admin, "only admin");
        _;
    }

    modifier whenNotPaused() {
        require(!paused, "vault is paused");
        _;
    }

    constructor(address initialAdmin) {
        require(initialAdmin != address(0), "zero admin");
        admin = initialAdmin;
    }

    function pause() external onlyAdmin {
        paused = true;
        emit Paused(msg.sender);
    }

    function unpause() external onlyAdmin {
        paused = false;
        emit Unpaused(msg.sender);
    }

    function createMandate(
        address agent,
        address token,
        address[] calldata allowlist,
        uint256 perTxCap,
        uint256 dailyCap,
        uint256 reviewThreshold,
        uint64 challengeWindowS,
        uint64 expiryDays
    ) external whenNotPaused returns (uint256 id) {
        require(agent != address(0) && agent != msg.sender, "invalid agent");
        require(token != address(0), "zero token");
        require(allowlist.length > 0 && allowlist.length <= MAX_ALLOWLIST, "invalid allowlist");
        require(perTxCap > 0 && dailyCap >= perTxCap, "daily cap below per-tx cap");
        require(reviewThreshold <= perTxCap, "threshold exceeds per-tx cap");
        require(challengeWindowS >= MIN_WINDOW_S && challengeWindowS <= MAX_WINDOW_S, "bad challenge window");
        require(expiryDays >= 1 && expiryDays <= MAX_EXPIRY_DAYS, "bad expiry days");

        id = nextMandateId++;
        uint64 nowTs = uint64(block.timestamp);
        uint64 today = nowTs / 1 days;

        Mandate storage m = _mandates[id];
        m.id = id;
        m.owner = msg.sender;
        m.agent = agent;
        m.token = token;
        m.perTxCap = perTxCap;
        m.dailyCap = dailyCap;
        m.reviewThreshold = reviewThreshold;
        m.challengeWindowS = challengeWindowS;
        m.expiresAt = nowTs + expiryDays * 1 days;
        m.state = MandateState.Active;
        m.dayIndex = today;
        m.createdAt = nowTs;

        for (uint256 i = 0; i < allowlist.length; i++) {
            address r = allowlist[i];
            require(r != address(0), "zero recipient");
            if (!isAllowedRecipient[id][r]) {
                isAllowedRecipient[id][r] = true;
                _allowlists[id].push(r);
            }
        }

        emit MandateCreated(id, msg.sender, agent, token);
    }

    function fund(uint256 mandateId, uint256 amount) external nonReentrant whenNotPaused {
        Mandate storage m = _requireMandate(mandateId);
        require(msg.sender == m.owner, "only owner");
        require(amount > 0, "zero amount");
        uint256 received = _safeTransferFrom(m.token, msg.sender, address(this), amount);
        m.balance += received;
        emit MandateFunded(mandateId, msg.sender, received);
    }

    /// @notice Withdraws unheld tokens back to the owner. Always allowed even when paused or revoked.
    function withdraw(uint256 mandateId, uint256 amount) external nonReentrant {
        Mandate storage m = _requireMandate(mandateId);
        require(msg.sender == m.owner, "only owner");
        require(amount > 0, "zero amount");
        uint256 available = m.balance - m.held;
        require(amount <= available, "exceeds available balance");
        m.balance -= amount;
        _safeTransfer(m.token, m.owner, amount);
        emit MandateWithdrawn(mandateId, m.owner, amount);
    }

    function revoke(uint256 mandateId) external {
        Mandate storage m = _requireMandate(mandateId);
        require(msg.sender == m.owner, "only owner");
        m.state = MandateState.Revoked;
        emit MandateRevoked(mandateId);
    }

    function updateLimits(
        uint256 mandateId,
        uint256 perTxCap,
        uint256 dailyCap,
        uint256 reviewThreshold,
        uint64 challengeWindowS
    ) external whenNotPaused {
        Mandate storage m = _requireMandate(mandateId);
        require(msg.sender == m.owner, "only owner");
        require(m.state == MandateState.Active, "mandate revoked");
        require(perTxCap > 0 && dailyCap >= perTxCap, "daily cap below per-tx cap");
        require(reviewThreshold <= perTxCap, "threshold exceeds per-tx cap");
        require(challengeWindowS >= MIN_WINDOW_S && challengeWindowS <= MAX_WINDOW_S, "bad challenge window");

        // Compare against what is really in force, including a queued change that is already due.
        _applyPendingIfReady(m);
        bool loosens = perTxCap > m.perTxCap
            || dailyCap > m.dailyCap
            || reviewThreshold > m.reviewThreshold
            || challengeWindowS < m.challengeWindowS;
        uint64 effectiveAt = uint64(block.timestamp) + m.challengeWindowS;

        // Every stricter value binds now, even when the same call also loosens something else.
        if (perTxCap < m.perTxCap) m.perTxCap = perTxCap;
        if (dailyCap < m.dailyCap) m.dailyCap = dailyCap;
        if (reviewThreshold < m.reviewThreshold) m.reviewThreshold = reviewThreshold;
        if (challengeWindowS > m.challengeWindowS) m.challengeWindowS = challengeWindowS;

        if (loosens) {
            m.pendingLimits = PendingLimits({
                perTxCap: perTxCap,
                dailyCap: dailyCap,
                reviewThreshold: reviewThreshold,
                challengeWindowS: challengeWindowS,
                effectiveAt: effectiveAt,
                exists: true
            });
            emit LimitsLooseningQueued(mandateId, effectiveAt);
        } else {
            delete m.pendingLimits;
            emit LimitsTightened(mandateId);
        }
    }

    function applyPendingLimits(uint256 mandateId) external {
        Mandate storage m = _requireMandate(mandateId);
        require(m.pendingLimits.exists, "nothing pending");
        require(block.timestamp >= m.pendingLimits.effectiveAt, "delay not passed");
        m.perTxCap = m.pendingLimits.perTxCap;
        m.dailyCap = m.pendingLimits.dailyCap;
        m.reviewThreshold = m.pendingLimits.reviewThreshold;
        m.challengeWindowS = m.pendingLimits.challengeWindowS;
        delete m.pendingLimits;
        emit LimitsApplied(mandateId);
    }

    function proposePayment(uint256 mandateId, uint256 amount, address recipient)
        external
        nonReentrant
        whenNotPaused
        returns (uint256 proposalId)
    {
        Mandate storage m = _requireMandate(mandateId);
        require(msg.sender == m.agent, "only agent");
        require(m.state == MandateState.Active, "mandate revoked");
        require(block.timestamp < m.expiresAt, "mandate expired");
        require(isAllowedRecipient[mandateId][recipient], "recipient not allowed");
        require(amount > 0, "zero amount");

        _applyPendingIfReady(m);
        _rollDay(m);

        require(amount <= m.perTxCap, "over per-payment cap");
        require(m.spentToday + amount <= m.dailyCap, "over daily cap");
        require(m.balance - m.held >= amount, "insufficient mandate balance");

        m.spentToday += amount;
        proposalId = nextProposalId++;
        uint64 nowTs = uint64(block.timestamp);

        if (amount <= m.reviewThreshold) {
            m.balance -= amount;
            _proposals[proposalId] = Proposal({
                id: proposalId,
                mandateId: mandateId,
                token: m.token,
                amount: amount,
                recipient: recipient,
                status: ProposalStatus.Executed,
                createdAt: nowTs,
                executableAt: nowTs
            });
            _safeTransfer(m.token, recipient, amount);
            emit PaymentExecuted(proposalId, mandateId, recipient, amount);
        } else {
            uint64 execAt = nowTs + m.challengeWindowS;
            m.held += amount;
            _proposals[proposalId] = Proposal({
                id: proposalId,
                mandateId: mandateId,
                token: m.token,
                amount: amount,
                recipient: recipient,
                status: ProposalStatus.Waiting,
                createdAt: nowTs,
                executableAt: execAt
            });
            emit PaymentHeld(proposalId, mandateId, recipient, amount, execAt);
        }
    }

    function execute(uint256 proposalId) external nonReentrant whenNotPaused {
        Proposal storage p = _requireProposal(proposalId);
        Mandate storage m = _requireMandate(p.mandateId);
        require(p.status == ProposalStatus.Waiting, "not waiting");
        require(m.state == MandateState.Active, "mandate revoked");
        require(block.timestamp < m.expiresAt, "mandate expired");
        require(block.timestamp >= p.executableAt || msg.sender == m.owner, "in challenge window");
        // The cap may have been lowered since this was proposed. Only the owner can still pay it.
        // A queued change that is already due counts.
        _applyPendingIfReady(m);
        require(p.amount <= m.perTxCap || msg.sender == m.owner, "over current per-payment cap");

        p.status = ProposalStatus.Executed;
        m.held -= p.amount;
        m.balance -= p.amount;
        _safeTransfer(p.token, p.recipient, p.amount);
        emit PaymentExecuted(proposalId, p.mandateId, p.recipient, p.amount);
    }

    function veto(uint256 proposalId) external {
        Proposal storage p = _requireProposal(proposalId);
        Mandate storage m = _requireMandate(p.mandateId);
        require(msg.sender == m.owner, "only owner");
        require(p.status == ProposalStatus.Waiting, "too late to veto");

        p.status = ProposalStatus.Vetoed;
        m.held -= p.amount;
        _refundBudget(m, p);
        emit PaymentVetoed(proposalId, p.mandateId);
    }

    function closeDeadProposal(uint256 proposalId) external {
        Proposal storage p = _requireProposal(proposalId);
        Mandate storage m = _requireMandate(p.mandateId);
        require(p.status == ProposalStatus.Waiting, "nothing to close");
        bool revoked = m.state == MandateState.Revoked;
        require(revoked || block.timestamp >= m.expiresAt, "mandate still active");

        p.status = revoked ? ProposalStatus.Cancelled : ProposalStatus.Expired;
        m.held -= p.amount;
        _refundBudget(m, p);
        emit DeadProposalClosed(proposalId, p.status);
    }

    function getMandate(uint256 mandateId) external view returns (Mandate memory) {
        return _mandates[mandateId];
    }

    function getProposal(uint256 proposalId) external view returns (Proposal memory) {
        return _proposals[proposalId];
    }

    function getAllowlist(uint256 mandateId) external view returns (address[] memory) {
        return _allowlists[mandateId];
    }

    function countMandates() external view returns (uint256) {
        return nextMandateId - 1;
    }

    function countProposals() external view returns (uint256) {
        return nextProposalId - 1;
    }

    function _requireMandate(uint256 id) internal view returns (Mandate storage m) {
        m = _mandates[id];
        require(m.id != 0, "mandate not found");
    }

    function _requireProposal(uint256 id) internal view returns (Proposal storage p) {
        p = _proposals[id];
        require(p.id != 0, "proposal not found");
    }

    function _rollDay(Mandate storage m) internal {
        uint64 today = uint64(block.timestamp) / 1 days;
        if (today != m.dayIndex) {
            m.dayIndex = today;
            m.spentToday = 0;
        }
    }

    function _applyPendingIfReady(Mandate storage m) internal {
        if (m.pendingLimits.exists && block.timestamp >= m.pendingLimits.effectiveAt) {
            m.perTxCap = m.pendingLimits.perTxCap;
            m.dailyCap = m.pendingLimits.dailyCap;
            m.reviewThreshold = m.pendingLimits.reviewThreshold;
            m.challengeWindowS = m.pendingLimits.challengeWindowS;
            delete m.pendingLimits;
            emit LimitsApplied(m.id);
        }
    }

    function _refundBudget(Mandate storage m, Proposal storage p) internal {
        uint64 createdDay = p.createdAt / 1 days;
        uint64 today = uint64(block.timestamp) / 1 days;
        if (createdDay == today && m.dayIndex == today) {
            m.spentToday = m.spentToday >= p.amount ? m.spentToday - p.amount : 0;
        }
    }

    function _safeTransfer(address token, address to, uint256 value) internal {
        (bool ok, bytes memory data) = token.call(abi.encodeWithSelector(IERC20Minimal.transfer.selector, to, value));
        require(ok && (data.length == 0 || abi.decode(data, (bool))), "token transfer failed");
    }

    function _safeTransferFrom(address token, address from, address to, uint256 value) internal returns (uint256) {
        uint256 beforeBal = IERC20Minimal(token).balanceOf(address(this));
        (bool ok, bytes memory data) = token.call(
            abi.encodeWithSelector(IERC20Minimal.transferFrom.selector, from, to, value)
        );
        require(ok && (data.length == 0 || abi.decode(data, (bool))), "token transferFrom failed");
        uint256 afterBal = IERC20Minimal(token).balanceOf(address(this));
        require(afterBal >= beforeBal, "balance decreased");
        return afterBal - beforeBal;
    }
}
