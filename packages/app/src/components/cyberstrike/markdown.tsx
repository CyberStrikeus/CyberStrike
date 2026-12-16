"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

import { cn } from "@/lib/utils";

// Renders assistant output as a normal chat bubble would: headings, lists, tables
// (gfm), links, inline code and fenced code blocks, styled via Tailwind Typography.
// Raw HTML in the model output is intentionally NOT rendered (react-markdown ignores
// it without rehype-raw), so a prompt-injected <script>/<img onerror> can't execute
// in the desktop app. Code blocks scroll horizontally instead of widening the thread.
export function Markdown({ children, className }: { children: string; className?: string }) {
  return (
    <div
      className={cn(
        "prose prose-sm dark:prose-invert max-w-none break-words",
        "prose-pre:overflow-x-auto prose-pre:rounded-lg prose-pre:text-xs prose-code:break-words",
        className,
      )}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: (props) => <a {...props} target="_blank" rel="noreferrer" />,
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
