/**
 * The set-password form's rules, shared by the page (client) and its action
 * (server). Pure, no Node APIs.
 */

export const PASSWORD_MIN_LENGTH = 8;
/** bcrypt ignores everything past 72 bytes; refuse rather than silently truncate. */
export const PASSWORD_MAX_BYTES = 72;

export const PASSWORD_MESSAGES = {
  tooShort: `Use at least ${PASSWORD_MIN_LENGTH} characters`,
  tooLong: "That's too long. Use a shorter password.",
  mismatch: "The two passwords don't match",
} as const;

export type PasswordErrors = Partial<Record<"password" | "confirm", string>>;

export function validateNewPassword(password: string, confirm: string): PasswordErrors {
  if (password.length < PASSWORD_MIN_LENGTH) return { password: PASSWORD_MESSAGES.tooShort };
  if (new TextEncoder().encode(password).length > PASSWORD_MAX_BYTES) return { password: PASSWORD_MESSAGES.tooLong };
  if (password !== confirm) return { confirm: PASSWORD_MESSAGES.mismatch };
  return {};
}
