import { yaml } from "@codemirror/lang-yaml";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { basicSetup } from "codemirror";
import { useEffect, useRef } from "react";

const theme = EditorView.theme(
  {
    "&": { height: "100%", fontSize: "12.5px", backgroundColor: "transparent", color: "#e5e9ff" },
    ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "1.6" },
    ".cm-content": { caretColor: "#fff", padding: "10px 0" },
    ".cm-gutters": { backgroundColor: "transparent", color: "rgb(229 233 255 / .3)", border: "none" },
    ".cm-activeLineGutter": { backgroundColor: "transparent", color: "rgb(229 233 255 / .75)" },
    ".cm-activeLine": { backgroundColor: "rgb(255 255 255 / .04)" },
    ".cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection": { backgroundColor: "rgb(139 156 255 / .32) !important" },
    ".cm-cursor": { borderLeftColor: "#fff" },
    ".cm-foldPlaceholder": { backgroundColor: "rgb(255 255 255 / .1)", border: "none", color: "#cfd6ff" },
    ".cm-searchMatch": { backgroundColor: "rgb(251 191 36 / .25)" },
    ".cm-panels": { backgroundColor: "#151827", color: "#e5e9ff", borderTop: "1px solid rgb(255 255 255 / .08)" },
    ".cm-panels input, .cm-panels button": { color: "#e5e9ff" },
    ".cm-tooltip": { backgroundColor: "#1a1d2b", border: "1px solid rgb(255 255 255 / .1)" },
  },
  { dark: true },
);

const highlight = HighlightStyle.define([
  { tag: [t.propertyName, t.definition(t.propertyName)], color: "#8fb8ff" },
  { tag: [t.string, t.special(t.string)], color: "#a6e3a1" },
  { tag: [t.number, t.bool, t.null], color: "#fab387" },
  { tag: [t.comment, t.lineComment], color: "rgb(229 233 255 / .38)", fontStyle: "italic" },
  { tag: [t.keyword, t.operator, t.punctuation, t.separator], color: "#cba6f7" },
  { tag: [t.meta, t.labelName], color: "#f5c2e7" },
]);

export default function CodeEditor({ value, onChange, language, onSave }: { value: string; onChange: (v: string) => void; language: "yaml" | "text"; onSave?: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const handlers = useRef({ onChange, onSave });
  handlers.current = { onChange, onSave };

  useEffect(() => {
    view.current = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          basicSetup,
          theme,
          syntaxHighlighting(highlight),
          ...(language === "yaml" ? [yaml()] : []),
          EditorState.tabSize.of(2),
          keymap.of([{ key: "Mod-s", preventDefault: true, run: () => (handlers.current.onSave?.(), true) }]),
          EditorView.updateListener.of((u) => u.docChanged && handlers.current.onChange(u.state.doc.toString())),
        ],
      }),
    });
    return () => view.current?.destroy();
  }, [language]);

  useEffect(() => {
    const v = view.current;
    if (v && v.state.doc.toString() !== value) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
  }, [value]);

  return <div ref={host} className="h-full min-h-0 select-text" />;
}
