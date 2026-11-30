import { TIMEZONE } from "../../shared/config.js";

export const $ = (id) => document.getElementById(id);

export function el(tag, props = {}, children = []) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

export function setMsg(node, text, kind = "") {
  node.textContent = text || "";
  node.className = `msg ${kind}`.trim();
}

export function renderKv(node, rows) {
  node.replaceChildren(...rows.flatMap(([k, v]) => [el("dt", { textContent: k }), el("dd", { textContent: v })]));
}

// YYYY-MM-DD theo giờ VN.
export function todayVn() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIMEZONE }).format(new Date());
}

const timeFmt = new Intl.DateTimeFormat("vi-VN", { timeZone: TIMEZONE, hour: "2-digit", minute: "2-digit" });

export function formatTime(iso) {
  return iso ? timeFmt.format(new Date(iso)) : "—";
}

export function addMinutes(iso, minutes) {
  return new Date(new Date(iso).getTime() + minutes * 60000).toISOString();
}
