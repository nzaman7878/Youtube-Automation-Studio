import React from 'react';
import { useParams } from 'react-router-dom';
import { BookOpen, Compass, FileText, Layers, Rocket, Shield, Wrench } from 'lucide-react';
import { DocsLayout } from '../components/docs/DocsLayout';

const DOC_GROUPS_PREVIEW = [
  {
    title: 'Getting Started',
    icon: Compass,
    description: 'Product vision, personas, developer onboarding, and local Docker setup.',
  },
  {
    title: 'Architecture & API',
    icon: Layers,
    description: 'Monorepo boundaries, MongoDB schemas, REST endpoints, n8n, and MCP tools.',
  },
  {
    title: 'Security & Compliance',
    icon: Shield,
    description: 'AES-256-GCM token vault, RBAC matrix, JWT rotation, and YouTube API policy.',
  },
  {
    title: 'Build & Design',
    icon: Wrench,
    description: '110-phase tracker, engineering guidelines, and Studio Obsidian design tokens.',
  },
  {
    title: 'Quality & Launch',
    icon: Rocket,
    description: 'Test strategy, debugging playbooks, production rollout, and go-live signoff.',
  },
];

export const DocsPage: React.FC = () => {
  const { '*': docSlug } = useParams();

  return (
    <DocsLayout
      breadcrumbs={
        <div className="flex items-center space-x-2 text-xs font-mono text-studio-text-muted">
          <span>Docs</span>
          <span>/</span>
          <span className="text-studio-text-primary">{docSlug || 'Overview'}</span>
        </div>
      }
    >
      <div className="space-y-8">
        <div className="space-y-3 pb-6 border-b border-studio-border-subtle">
          <div className="inline-flex items-center space-x-2 px-2.5 py-1 rounded-full bg-studio-accent-cyan/10 border border-studio-accent-cyan/30 text-studio-accent-cyan text-xs font-semibold">
            <BookOpen className="w-3.5 h-3.5" />
            <span>In-App Engineering Documentation</span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tighter text-studio-text-primary">
            YT Automation Studio Documentation
          </h1>
          <p className="text-studio-text-secondary text-base leading-relaxed">
            Welcome to the live documentation hub. Every architectural spec, security guarantee,
            database schema, API contract, and launch checklist lives inside <code>/docs/*.md</code>{' '}
            and renders natively here.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {DOC_GROUPS_PREVIEW.map((group) => {
            const Icon = group.icon;
            return (
              <div
                key={group.title}
                className="glass-panel rounded-xl p-5 space-y-2 hover:border-studio-border-highlight transition-colors"
              >
                <div className="flex items-center space-x-2.5">
                  <div className="w-8 h-8 rounded-lg bg-studio-surface-2 border border-studio-border-subtle flex items-center justify-center text-studio-accent-red">
                    <Icon className="w-4 h-4" />
                  </div>
                  <h2 className="text-base font-semibold text-studio-text-primary">{group.title}</h2>
                </div>
                <p className="text-xs text-studio-text-secondary leading-relaxed">
                  {group.description}
                </p>
              </div>
            );
          })}
        </div>

        <div className="p-4 rounded-xl bg-studio-surface-1 border border-studio-border-subtle flex items-start space-x-3 text-xs text-studio-text-secondary">
          <FileText className="w-4 h-4 text-studio-accent-amber shrink-0 mt-0.5" />
          <div>
            <span className="font-semibold text-studio-text-primary">Shell Ready:</span> Layout,
            3-column navigation slots, theme switching, and mobile drawer are active. Markdown
            rendering (Phase 12) and full 15-document sidebar routes (Phase 13) connect into these
            slots next.
          </div>
        </div>
      </div>
    </DocsLayout>
  );
};
