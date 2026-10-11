/** Art uses the existing portfolio register; each item belongs to one list. */
export function selectAlternativeSection<T extends { category: string | null }>(
  items: T[],
  section: "alternatives" | "art",
): T[] {
  return items.filter(item => {
    const isArt = item.category?.trim().toLowerCase() === "art";
    return section === "art" ? isArt : !isArt;
  });
}
