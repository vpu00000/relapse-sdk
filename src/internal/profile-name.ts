// SPDX-License-Identifier: GPL-3.0-or-later

export function isValidName(name: string): boolean {
  return typeof name === "string" && /^[a-zA-Z0-9._-]{1,64}$/u.test(name) && name !== "." && name !== "..";
}
