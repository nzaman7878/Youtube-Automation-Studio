import React, { useState } from 'react';
import hljs from 'highlight.js';
import { Check, Copy, Terminal } from 'lucide-react';

export interface CodeBlockProps {
  language?: string;
  code: string;
}

export const CodeBlock: React.FC<CodeBlockProps> = ({ language, code }) => {
  const [copied, setCopied] = useState(false);

  const normalizedLang = language?.toLowerCase().trim() || '';
  const isRegistered = Boolean(normalizedLang && hljs.getLanguage(normalizedLang));

  const highlightedHtml = React.useMemo(() => {
    try {
      if (isRegistered && normalizedLang) {
        return hljs.highlight(code, { language: normalizedLang, ignoreIllegals: true }).value;
      }
      return hljs.highlightAuto(code).value;
    } catch {
      return code
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    }
  }, [code, isRegistered, normalizedLang]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback ignored if clipboard permissions are restricted
    }
  };

  return (
    <div className="my-5 rounded-xl overflow-hidden border border-studio-border-medium bg-studio-surface-1 shadow-elevation-1 group">
      <div className="flex items-center justify-between px-4 py-2 bg-studio-surface-2/80 border-b border-studio-border-subtle">
        <div className="flex items-center space-x-2 text-xs font-mono text-studio-text-secondary">
          <Terminal className="w-3.5 h-3.5 text-studio-accent-cyan" />
          <span className="uppercase tracking-wider">{normalizedLang || 'text'}</span>
        </div>

        <button
          type="button"
          onClick={() => {
            void handleCopy();
          }}
          aria-label="Copy code to clipboard"
          className="flex items-center space-x-1.5 px-2.5 py-1 rounded-md text-xs font-medium text-studio-text-secondary hover:text-studio-text-primary hover:bg-studio-surface-1 border border-transparent hover:border-studio-border-subtle transition-all"
        >
          {copied ? (
            <>
              <Check className="w-3.5 h-3.5 text-studio-accent-emerald" />
              <span className="text-studio-accent-emerald">Copied</span>
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>

      <pre className="p-4 overflow-x-auto text-[13px] leading-relaxed font-mono m-0 bg-transparent">
        <code
          className={`hljs ${normalizedLang ? `language-${normalizedLang}` : ''}`}
          dangerouslySetInnerHTML={{ __html: highlightedHtml }}
        />
      </pre>
    </div>
  );
};
