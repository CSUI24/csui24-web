export type LinkPreview = {
  url: string;
  title: string | null;
  description: string | null;
  image: string | null;
  siteName: string | null;
};

// An explicit http(s):// or www. link, or a bare domain such as forms.gle/abc.
const LINK_PATTERN =
  /(?:https?:\/\/|www\.)[^\s<>"']+|\b(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z]{2,}(?:\/[^\s<>"']*)?/i;

const LINK_PATTERN_GLOBAL = new RegExp(LINK_PATTERN.source, "gi");

export function replaceLinks(text: string, replacer: (link: string) => string) {
  return text.replace(LINK_PATTERN_GLOBAL, replacer);
}

export function findFirstLink(text: string) {
  const match = LINK_PATTERN.exec(text);
  if (!match) return null;

  let link = match[0].replace(/[.,!?;:'"]+$/, "");
  // Drop a closing bracket that belongs to the sentence, not the URL.
  while (/[)\]]$/.test(link)) {
    const open = link.endsWith(")") ? "(" : "[";
    const close = link.at(-1)!;
    if (link.split(open).length >= link.split(close).length) break;
    link = link.slice(0, -1);
  }

  return link || null;
}
