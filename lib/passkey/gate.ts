/** The claim receipt's Done rule: at least one backup, and the person has read who can recover the account (nobody). */
export const canFinish = (s: { passkey: boolean; keySaved: boolean; understood: boolean }): boolean => s.understood && (s.passkey || s.keySaved);
