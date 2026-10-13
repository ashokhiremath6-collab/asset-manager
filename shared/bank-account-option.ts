export type BankAccountOption = {
  id: string;
  name: string;
  currency?: string;
  entityId?: string | null;
  entityName?: string | null;
  accountNumberMasked?: string | null;
};

export function maskBankAccountNumber(value: string | null | undefined): string | null {
  const number = value?.trim().replace(/\s+/g, "");
  if (!number) return null;
  return number.length <= 4
    ? "•".repeat(number.length)
    : `••••${number.slice(-4)}`;
}

export function bankAccountOptionLabel(account: BankAccountOption): string {
  return [
    account.name,
    account.accountNumberMasked || "Account number not recorded",
    account.entityName || "Owner not recorded",
  ].join(" — ");
}
