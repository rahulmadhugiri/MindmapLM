// lib/md.js
import { marked } from "marked";
import DOMPurify from "isomorphic-dompurify";

// Optional: make links open in new tabs
const renderer = new marked.Renderer();
renderer.link = ({ href, title, text }) => {
  // Handle both old and new marked.js API (token object vs arguments)
  const safeHref = href || '#';
  const safeTitle = title ? ` title="${title}"` : "";
  const safeText = text || href || 'link';
  return `<a href="${safeHref}"${safeTitle} target="_blank" rel="noopener noreferrer">${safeText}</a>`;
};

marked.setOptions({
  gfm: true,
  breaks: true,       // newline -> <br>, feels ChatGPT-ish
  smartLists: true,
  renderer
});

export function renderMarkdown(md = "") {
  const raw = marked.parse(md);
  return DOMPurify.sanitize(raw, {
    ALLOWED_TAGS: [
      "a","p","strong","em","ul","ol","li","br","code","pre",
      "blockquote","h1","h2","h3","h4","h5","h6","hr","table","thead","tbody","tr","th","td","span"
    ],
    ALLOWED_ATTR: ["href","title","target","rel","class"]
  });
}
