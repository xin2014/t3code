import type { ContextMenuItem } from "@t3tools/contracts/ipc";
import { mSource, msg } from "gt-react";

import { isContextMenuOpen } from "./contextMenuFallback";
import { contextMenuSourceOf } from "./contextMenuSource";
import { readTextFromClipboard, writeTextToClipboard } from "./hooks/useCopyToClipboard";
import { readLocalApi } from "./localApi";
import { isMacPlatform } from "./lib/utils";

// The platform's own edit menu cannot match the app, so the app draws every menu. The fork
// also hides the desktop main process's native menu; this is the web counterpart.
type TextContextMenuAction = "cut" | "copy" | "paste" | "select-all";

interface SelectionSnapshot {
  /** The editable host, or null for a plain text selection. */
  readonly editable: HTMLElement | null;
  readonly text: string;
  readonly range: Range | null;
  readonly inputSelection: { readonly start: number; readonly end: number } | null;
}

const MENU_BUTTON_SELECTOR = "[data-context-menu]";
const NON_TEXT_INPUT_TYPES = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);

const isTextInput = (element: Element | null): element is HTMLInputElement | HTMLTextAreaElement =>
  element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement;

function resolveEditableTarget(path: readonly EventTarget[]): HTMLElement | null {
  for (const node of path) {
    if (node instanceof HTMLTextAreaElement) {
      return node.disabled || node.readOnly ? null : node;
    }
    if (node instanceof HTMLInputElement) {
      return node.disabled || node.readOnly || NON_TEXT_INPUT_TYPES.has(node.type) ? null : node;
    }
    if (node instanceof HTMLElement && node.isContentEditable) {
      return node;
    }
  }
  return null;
}

function readInputSelection(
  input: HTMLInputElement | HTMLTextAreaElement,
): { start: number; end: number } | null {
  try {
    const { selectionStart, selectionEnd } = input;
    return selectionStart === null || selectionEnd === null
      ? null
      : { start: selectionStart, end: selectionEnd };
  } catch {
    return null;
  }
}

function readSnapshot(path: readonly EventTarget[]): SelectionSnapshot {
  const editable = resolveEditableTarget(path);
  if (isTextInput(editable)) {
    const inputSelection = readInputSelection(editable);
    return {
      editable,
      text: inputSelection ? editable.value.slice(inputSelection.start, inputSelection.end) : "",
      range: null,
      inputSelection,
    };
  }

  const selection = window.getSelection();
  const range = selection && selection.rangeCount > 0 ? selection.getRangeAt(0).cloneRange() : null;
  const selectionBelongsToEditor =
    editable === null || (range !== null && editable.contains(range.commonAncestorContainer));
  return {
    editable,
    text: selectionBelongsToEditor ? (selection?.toString() ?? "") : "",
    range: selectionBelongsToEditor ? range : null,
    inputSelection: null,
  };
}

function buildItems(
  snapshot: SelectionSnapshot,
): readonly ContextMenuItem<TextContextMenuAction>[] {
  const modifier = isMacPlatform(navigator.platform) ? "⌘" : "Ctrl+";
  const hasSelection = snapshot.text.length > 0;
  const copy: ContextMenuItem<TextContextMenuAction> = {
    id: "copy",
    label: mSource(msg("Copy")),
    detail: `${modifier}C`,
    disabled: !hasSelection,
  };
  const selectAll: ContextMenuItem<TextContextMenuAction> = {
    id: "select-all",
    label: mSource(msg("Select all")),
    detail: `${modifier}A`,
    separatorBefore: true,
  };

  if (snapshot.editable === null) {
    return hasSelection ? [copy, selectAll] : [];
  }

  const canPaste =
    typeof navigator !== "undefined" && typeof navigator.clipboard?.readText === "function";
  return [
    {
      id: "cut",
      label: mSource(msg({ context: "Edit menu item" })`Cut`),
      detail: `${modifier}X`,
      disabled: !hasSelection,
    },
    copy,
    { id: "paste", label: mSource(msg("Paste")), detail: `${modifier}V`, disabled: !canPaste },
    selectAll,
  ];
}

function restoreSelection(snapshot: SelectionSnapshot): void {
  const { editable } = snapshot;
  if (editable === null) return;
  editable.focus({ preventScroll: true });
  if (isTextInput(editable)) {
    const { inputSelection } = snapshot;
    if (inputSelection) {
      try {
        editable.setSelectionRange(inputSelection.start, inputSelection.end);
      } catch {}
    }
    return;
  }
  if (snapshot.range === null) return;
  const selection = window.getSelection();
  if (!selection) return;
  selection.removeAllRanges();
  selection.addRange(snapshot.range);
}

function insertIntoInput(input: HTMLInputElement | HTMLTextAreaElement, text: string): void {
  const inputSelection = readInputSelection(input);
  input.setRangeText(
    text,
    inputSelection?.start ?? input.value.length,
    inputSelection?.end ?? input.value.length,
    "end",
  );
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

async function runAction(
  action: TextContextMenuAction,
  snapshot: SelectionSnapshot,
): Promise<void> {
  if (action === "select-all") {
    restoreSelection(snapshot);
    if (isTextInput(snapshot.editable)) {
      snapshot.editable.select();
    } else {
      document.execCommand("selectAll");
    }
    return;
  }

  if (snapshot.editable === null) {
    if (action === "copy" && snapshot.text.length > 0) {
      await writeTextToClipboard(snapshot.text).catch(() => undefined);
    }
    return;
  }

  restoreSelection(snapshot);

  if (action === "paste") {
    const text = await readTextFromClipboard().catch(() => null);
    if (!text) return;
    if (isTextInput(snapshot.editable)) {
      insertIntoInput(snapshot.editable, text);
    } else {
      document.execCommand("insertText", false, text);
    }
    return;
  }

  document.execCommand(action === "cut" ? "cut" : "copy");
}

function openMenu(
  items: readonly ContextMenuItem<TextContextMenuAction>[],
  event: MouseEvent,
  snapshot: SelectionSnapshot,
): void {
  const api = readLocalApi();
  if (!api) return;
  void api.contextMenu
    .show(items, { x: event.clientX, y: event.clientY }, contextMenuSourceOf(event))
    .then((action) => {
      if (action !== null) void runAction(action, snapshot);
    });
}

function isInsideAppMenu(path: readonly EventTarget[]): boolean {
  return path.some(
    (node) => node instanceof Element && node.closest(MENU_BUTTON_SELECTOR) !== null,
  );
}

let installed = false;

export function installTextContextMenu(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;

  // Text menus open after the event so a component's own menu wins; native menus are
  // suppressed here because the platform menu never matches the app.
  window.addEventListener(
    "contextmenu",
    (event) => {
      if (event.defaultPrevented || isInsideAppMenu(event.composedPath())) return;
      const snapshot = readSnapshot(event.composedPath());
      if (snapshot.editable === null && snapshot.text.length === 0) return;
      event.preventDefault();
      queueMicrotask(() => {
        if (isContextMenuOpen()) return;
        const items = buildItems(snapshot);
        if (items.length > 0) openMenu(items, event, snapshot);
      });
    },
    true,
  );

  window.addEventListener("contextmenu", (event) => {
    if (event.defaultPrevented || isInsideAppMenu(event.composedPath())) return;
    event.preventDefault();
    const snapshot = readSnapshot(event.composedPath());
    const items = buildItems(snapshot);
    if (items.length > 0) openMenu(items, event, snapshot);
  });
}
