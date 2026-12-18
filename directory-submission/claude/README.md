# Claude directory track

The first submission (the full connector at `/mcp`) was not approved. The reviewer's note: the directory allows no cryptocurrency transactions, whoever signs or approves them, so every tool or step that prepares, signs or sends one has to go. Reading prices and balances may stay.

What is submitted now is a separate, read-only connector at `https://usebridle.xyz/mcp/read`. It is not the paying connector with a tool hidden:

- It serves eight lookup tools and refuses every other name. `propose_payment` is gone, and so is `check_payment`, the dry run that comes before a payment.
- Its OAuth sign-in has its own issuer (`/read`), approval page (`/app/authorize/read`) and token endpoint. The token holds the owner's account name and no key, so the server has nothing to sign with. Its tokens are refused by `/mcp`, and `/mcp` tokens are refused by it.
- Its server instructions tell Claude it cannot move money, and to send the user to Bridle for anything that would.

The full connector at `/mcp` and the `bridle-mcp` npm package are unchanged and are not part of this listing.

`listing.md` holds the text for the submission form. `policy-exception-request.md` is the earlier draft for the paying connector and is no longer used.
