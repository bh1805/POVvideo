import type { ReactNode } from "react";

interface MarkdownViewProps {
  content: string;
}

function renderInline(text: string): ReactNode[] {
  const tokens = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return tokens.map((token, idx) => {
    if (token.startsWith("`") && token.endsWith("`") && token.length >= 2) {
      return (
        <code
          key={idx}
          className="rounded border border-zinc-800 bg-zinc-950 px-1 py-0.5 font-mono text-[11px] text-zinc-200"
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    if (token.startsWith("**") && token.endsWith("**") && token.length >= 4) {
      return (
        <strong key={idx} className="font-semibold text-zinc-100">
          {token.slice(2, -2)}
        </strong>
      );
    }
    return <span key={idx}>{token}</span>;
  });
}

export function MarkdownView({ content }: MarkdownViewProps) {
  const lines = content.split(/\r?\n/);
  const blocks: ReactNode[] = [];
  let listItems: string[] = [];
  let listOrdered = false;
  let keyCounter = 0;

  function flushList() {
    if (listItems.length === 0) return;
    const key = `list-${keyCounter++}`;
    if (listOrdered) {
      blocks.push(
        <ol
          key={key}
          className="list-decimal space-y-1 pl-5 text-xs leading-relaxed text-zinc-300"
        >
          {listItems.map((item, i) => (
            <li key={i}>{renderInline(item)}</li>
          ))}
        </ol>,
      );
    } else {
      blocks.push(
        <ul
          key={key}
          className="list-disc space-y-1 pl-5 text-xs leading-relaxed text-zinc-300"
        >
          {listItems.map((item, i) => (
            <li key={i}>{renderInline(item)}</li>
          ))}
        </ul>,
      );
    }
    listItems = [];
  }

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushList();
      continue;
    }

    const unordered = line.match(/^[-*]\s+(.*)$/);
    if (unordered) {
      if (listItems.length > 0 && listOrdered) flushList();
      listOrdered = false;
      listItems.push(unordered[1]);
      continue;
    }

    const ordered = line.match(/^\d+\.\s+(.*)$/);
    if (ordered) {
      if (listItems.length > 0 && !listOrdered) flushList();
      listOrdered = true;
      listItems.push(ordered[1]);
      continue;
    }

    flushList();

    if (line.startsWith("### ")) {
      blocks.push(
        <h4
          key={`h-${keyCounter++}`}
          className="pt-2 text-xs font-semibold uppercase tracking-wider text-zinc-200"
        >
          {renderInline(line.slice(4))}
        </h4>,
      );
    } else if (line.startsWith("## ")) {
      blocks.push(
        <h3
          key={`h-${keyCounter++}`}
          className="pt-2 text-xs font-semibold uppercase tracking-wider text-zinc-100"
        >
          {renderInline(line.slice(3))}
        </h3>,
      );
    } else if (line.startsWith("# ")) {
      blocks.push(
        <h2
          key={`h-${keyCounter++}`}
          className="text-sm font-semibold text-zinc-100"
        >
          {renderInline(line.slice(2))}
        </h2>,
      );
    } else {
      blocks.push(
        <p
          key={`p-${keyCounter++}`}
          className="text-xs leading-relaxed text-zinc-300"
        >
          {renderInline(line)}
        </p>,
      );
    }
  }

  flushList();

  return <div className="space-y-2">{blocks}</div>;
}
