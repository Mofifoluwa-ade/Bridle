/** Stablecoin base units (6 decimals) as a plain number. Never parse formatUnits output: it has thousands commas. */
export const stableToNumber = (amount: string): number => Number(BigInt(amount)) / 1_000_000;
