/**
 * Converts a title to a URL-friendly slug
 * - Converts to lowercase
 * - Removes quotes
 * - Replaces non-alphanumeric characters with hyphens
 * - Trims leading and trailing hyphens
 * - Limits length to 60 characters
 */
export function slugifyTitle(title: string) {
  return title
    .toLowerCase()
    .replace(/['"]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "untitled";
}
