export const nameHint = "Use at least two letters for your name.";
export const emailHint = "Enter an email address like you@example.com.";
export function validName(name: string) {
  return (
    (name.match(/\p{L}/gu)?.length ?? 0) >= 2 &&
    new TextEncoder().encode(name.trim()).length <= 255 &&
    !/[\p{Cc}]/u.test(name)
  );
}
export function validEmail(value: string) {
  const parts = value.split("@");
  if (parts.length !== 2 || value.length > 254) return false;
  const [user, domain] = parts;
  if (
    !user ||
    user.length > 64 ||
    user.startsWith(".") ||
    user.endsWith(".") ||
    user.includes("..") ||
    !/^[a-z0-9.!#$%&'*+/=?^_{|}~-]+$/i.test(user)
  )
    return false;
  const labels = domain.split(".");
  return (
    labels.length >= 2 &&
    /^(?:[a-z]{2,63}|xn--[a-z0-9-]+)$/i.test(labels.at(-1)!) &&
    labels.every((label) =>
      /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label),
    )
  );
}
