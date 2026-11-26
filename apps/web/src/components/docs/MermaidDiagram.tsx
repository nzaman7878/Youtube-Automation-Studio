import React, { useEffect, useId, useState } from 'react';
import mermaid from 'mermaid';
import { GitBranch, AlertTriangle } from 'lucide-react';
import { useThemeStore } from '../../stores/theme.store';

export interface MermaidDiagramProps {
  chart: string;
}

export const MermaidDiagram: React.FC<MermaidDiagramProps> = ({ chart }) => {
  const rawId = useId();
  const diagramId = `mermaid-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const theme = useThemeStore((state) => state.theme);
  const [svgOutput, setSvgOutput] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function renderChart() {
      try {
        mermaid.initialize({
          startOnLoad: false,
          theme: theme === 'dark' ? 'dark' : 'default',
          securityLevel: 'strict',
          fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
          themeVariables:
            theme === 'dark'
              ? {
                  darkMode: true,
                  background: '#0d111a',
                  primaryColor: '#131824',
                  primaryTextColor: '#f8fafc',
                  primaryBorderColor: '#ff2a36',
                  lineColor: '#94a3b8',
                  secondaryColor: '#1e293b',
                  tertiaryColor: '#07090e',
                }
              : undefined,
        });

        const { svg } = await mermaid.render(diagramId, chart.trim());
        if (!cancelled) {
          setSvgOutput(svg);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to render Mermaid diagram');
          setSvgOutput(null);
        }
      }
    }

    void renderChart();

    return () => {
      cancelled = true;
    };
  }, [chart, diagramId, theme]);

  return (
    <div className="my-6 rounded-xl border border-studio-border-medium bg-studio-surface-1 overflow-hidden shadow-elevation-1">
      <div className="px-4 py-2 bg-studio-surface-2/80 border-b border-studio-border-subtle flex items-center justify-between">
        <div className="flex items-center space-x-2 text-xs font-mono text-studio-text-secondary">
          <GitBranch className="w-3.5 h-3.5 text-studio-accent-purple" />
          <span className="uppercase tracking-wider">Mermaid Architecture Diagram</span>
        </div>
      </div>

      <div className="p-5 overflow-x-auto flex justify-center">
        {error ? (
          <div className="w-full space-y-2 text-xs">
            <div className="flex items-center space-x-2 text-studio-accent-amber">
              <AlertTriangle className="w-4 h-4" />
              <span>Diagram preview unavailable: {error}</span>
            </div>
            <pre className="p-3 rounded-lg bg-studio-surface-2 text-studio-text-secondary font-mono overflow-x-auto">
              {chart}
            </pre>
          </div>
        ) : svgOutput ? (
          <div
            data-testid="mermaid-svg-container"
            className="max-w-full [&>svg]:max-w-full [&>svg]:h-auto"
            dangerouslySetInnerHTML={{ __html: svgOutput }}
          />
        ) : (
          <div className="py-8 text-xs font-mono text-studio-text-muted animate-pulse">
            Rendering diagram...
          </div>
        )}
      </div>
    </div>
  );
};
