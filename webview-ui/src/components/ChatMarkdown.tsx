/** custom: a chat reply's markdown as React elements (parsed by chatMarkdownParser.ts). */

import type { ReactNode } from 'react';
import { useMemo } from 'react';

import type { Block, Inline } from './chatMarkdownParser.js';
import { parseMarkdown } from './chatMarkdownParser.js';

function inline(nodes: Inline[]): ReactNode[] {
  return nodes.map((n, i) => {
    switch (n.t) {
      case 'text':
        return n.text;
      case 'br':
        return <br key={i} />;
      case 'code':
        return <code key={i}>{n.text}</code>;
      case 'bold':
        return <strong key={i}>{inline(n.children)}</strong>;
      case 'italic':
        return <em key={i}>{inline(n.children)}</em>;
      case 'link':
        return (
          <a key={i} href={n.href} target="_blank" rel="noopener noreferrer">
            {inline(n.children)}
          </a>
        );
    }
  });
}

function block(b: Block, i: number): ReactNode {
  switch (b.t) {
    case 'p':
      return <p key={i}>{inline(b.inline)}</p>;
    case 'h':
      return (
        <div key={i} className={`chat-md-h chat-md-h${Math.min(b.level, 3)}`}>
          {inline(b.inline)}
        </div>
      );
    case 'code':
      return <pre key={i}>{b.text}</pre>;
    case 'list':
      return b.ordered ? (
        <ol key={i} start={b.start}>
          {b.items.map((item, j) => (
            <li key={j}>{inline(item)}</li>
          ))}
        </ol>
      ) : (
        <ul key={i}>
          {b.items.map((item, j) => (
            <li key={j}>{inline(item)}</li>
          ))}
        </ul>
      );
    case 'table':
      return (
        <div key={i} className="chat-md-table">
          <table>
            <thead>
              <tr>
                {b.head.map((c, j) => (
                  <th key={j}>{inline(c)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((row, r) => (
                <tr key={r}>
                  {row.map((c, j) => (
                    <td key={j}>{inline(c)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'quote':
      return <blockquote key={i}>{inline(b.inline)}</blockquote>;
    case 'hr':
      return <hr key={i} />;
  }
}

export function ChatMarkdown({ text }: { text: string }) {
  const blocks = useMemo(() => parseMarkdown(text), [text]);
  return <div className="chat-md">{blocks.map(block)}</div>;
}
