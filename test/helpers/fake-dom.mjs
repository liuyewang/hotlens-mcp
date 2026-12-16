/**
 * Minimal non-visual DOM fake for Task 6 tests.
 *
 * This is a behavior-level stand-in: it supports createElement, attributes,
 * textContent, children, event listeners, detach and attribute-safe querying.
 * It does NOT parse HTML, run scripts, lay out, or emulate a real browser;
 * assertions here are DOM-fake evidence only, not browser or screen-reader
 * verification.
 */

let nextId = 0;

export class FakeElement {
  constructor(tagName, doc) {
    this.tagName = String(tagName).toLowerCase();
    this.doc = doc;
    this.children = [];
    this.parentElement = null;
    this.attributes = {};
    this.listeners = {};
    this._text = "";
    this.className = "";
    this.id = "";
    this.hidden = false;
    this.type = "";
  }

  get textContent() {
    if (this.children.length === 0) return this._text;
    return this._text + this.children.map((child) => child.textContent).join("");
  }

  set textContent(value) {
    this._text = value == null ? "" : String(value);
    this.children = [];
  }

  setAttribute(name, value) {
    this.attributes[name] = value == null ? "" : String(value);
  }

  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attributes, name)
      ? this.attributes[name]
      : null;
  }

  hasAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attributes, name);
  }

  removeAttribute(name) {
    delete this.attributes[name];
  }

  append(...nodes) {
    for (const node of nodes) this.appendChild(node);
  }

  appendChild(node) {
    if (node) {
      node.parentElement = this;
      this.children.push(node);
    }
    return node;
  }

  prepend(...nodes) {
    for (const node of [...nodes].reverse()) this.appendChild(node);
  }

  replaceChildren(...nodes) {
    this.children = [];
    for (const node of nodes) this.appendChild(node);
  }

  addEventListener(type, fn) {
    (this.listeners[type] ??= []).push(fn);
  }

  removeEventListener(type, fn) {
    const list = this.listeners[type] ?? [];
    this.listeners[type] = list.filter((entry) => entry !== fn);
  }

  dispatch(type, event = {}) {
    for (const fn of this.listeners[type] ?? []) fn(event);
  }

  remove() {
    const parent = this.parentElement;
    if (parent) {
      const index = parent.children.indexOf(this);
      if (index >= 0) parent.children.splice(index, 1);
    }
    this.parentElement = null;
  }

  _match(selector) {
    if (selector.startsWith("#")) return this.id === selector.slice(1);
    if (selector.startsWith(".")) return this.className.split(/\s+/).includes(selector.slice(1));
    return this.tagName === selector;
  }

  querySelector(selector) {
    const [base, rest] = selector.split(/\s+/);
    for (const child of this.children) {
      if (child._match(base)) {
        if (!rest) return child;
        const found = child.querySelector(rest);
        if (found) return found;
      }
      const deep = child.querySelector(selector);
      if (deep) return deep;
    }
    return null;
  }

  querySelectorAll(selector) {
    const [base, rest] = selector.split(/\s+/);
    const out = [];
    for (const child of this.children) {
      if (child._match(base)) {
        if (!rest) out.push(child);
        else out.push(...child.querySelectorAll(rest));
      }
      out.push(...child.querySelectorAll(selector));
    }
    return out;
  }

  getElementsByClassName(name) {
    return this.querySelectorAll(`.${name}`);
  }

  get uniqueId() {
    return `fake-${nextId++}`;
  }
}

export class FakeDocument {
  constructor() {
    this._registry = new Map();
    this.body = new FakeElement("body", this);
  }

  createElement(tagName) {
    return new FakeElement(tagName, this);
  }

  register(id, element) {
    this._registry.set(id, element);
  }

  getElementById(id) {
    return this._registry.get(id) ?? null;
  }

  querySelector(selector) {
    if (selector.startsWith("#")) return this.getElementById(selector.slice(1));
    return this.body.querySelector(selector);
  }
}

/**
 * Build a document whose static shell mirrors the real ids in boards.html,
 * so a controller under test can look them up by id.
 */
export function makeDocument(ids = [
  "board-search",
  "board-picker",
  "board-status",
  "board-list",
  "load-more",
  "category-chips",
  "platform-chips",
  "board-heading",
  "board-meta",
  "board-retry",
  "board-favorites",
]) {
  const doc = new FakeDocument();
  for (const id of ids) doc.register(id, new FakeElement("div", doc));
  return doc;
}
