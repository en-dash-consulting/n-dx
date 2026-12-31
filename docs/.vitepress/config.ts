import { defineConfig } from "vitepress";

export default defineConfig({
  title: "n-dx",
  description: "AI-powered development toolkit",
  base: "/",

  // Generates sitemap.xml at build time, so it can never drift from the pages
  // that actually exist — the reason not to hand-write one for a docs site
  // that gains and loses pages every week.
  sitemap: {
    hostname: "https://docs.n-dx.dev",
    transformItems: (items) =>
      // docs/archive/index.md says every page under it is unmaintained and
      // "not a description of how n-dx works today". A sitemap is a request
      // to index; asking Google to index 17 pages the project has already
      // disowned would put stale answers in front of people looking for
      // current ones.
      items.filter((item) => !item.url.startsWith("archive/")),
  },

  head: [
    ["link", { rel: "icon", type: "image/png", href: "/n-dx-logo.png" }],
    ["script", { async: "", src: "https://www.googletagmanager.com/gtag/js?id=G-C1ZPPSFEZD" }],
    ["script", {}, "window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}gtag('js',new Date());gtag('config','G-C1ZPPSFEZD')"],
  ],

  themeConfig: {
    logo: "/n-dx-logo.png",
    siteTitle: "n-dx",

    nav: [
      { text: "Guide", link: "/guide/getting-started" },
      { text: "0.10.0", link: "/releases/0.10.0" },
      { text: "Architecture", link: "/architecture/overview" },
      { text: "Packages", link: "/packages/overview" },
      { text: "Extensions", link: "/extensions/" },
      { text: "Contributing", link: "/contributing/testing" },
    ],

    sidebar: {
      "/guide/": [
        {
          text: "Guide",
          items: [
            { text: "Quickstart", link: "/guide/quickstart" },
            { text: "Dashboard Walkthrough", link: "/guide/dashboard-walkthrough" },
            { text: "Dashboard Failures and Fixes", link: "/guide/dashboard-failures" },
            { text: "Keys and Tokens", link: "/guide/keys-and-tokens" },
            { text: "Existing Project Onboarding", link: "/guide/existing-project" },
            { text: "Getting Started", link: "/guide/getting-started" },
            { text: "Standalone Executable", link: "/guide/standalone-executable" },
            { text: "Workflow", link: "/guide/workflow" },
            { text: "Commands", link: "/guide/commands" },
            { text: "Configuration", link: "/guide/configuration" },
            { text: "Skills Reference", link: "/guide/skills" },
            { text: "MCP Integration", link: "/guide/mcp" },
            { text: "Self-Heal Loop", link: "/guide/self-heal" },
            { text: "PRD Storage Layout", link: "/guide/prd-storage" },
            { text: "Codebase Onboarding", link: "/guide/onboarding" },
            { text: "Run While You Sleep", link: "/guide/overnight" },
            { text: "Spec-Driven Development", link: "/guide/spec-driven" },
            { text: "n-dx vs Spec Kit", link: "/guide/n-dx-vs-spec-kit" },
            { text: "Cleaning Up a Vibe-Coded App", link: "/guide/vibe-cleanup" },
            { text: "Keeping Your PRD Alive", link: "/guide/change-management" },
            { text: ".gitignore Setup", link: "/guide/gitignore" },
            { text: "Troubleshooting", link: "/guide/troubleshooting" },
          ],
        },
        {
          text: "Concepts",
          items: [
            { text: "The PRD", link: "/guide/concepts/" },
            { text: "Glossary", link: "/guide/concepts/glossary" },
            { text: "Changes and Apply", link: "/guide/concepts/changes-and-apply" },
            { text: "Bugs and Hotfixes", link: "/guide/concepts/bugs-and-hotfixes" },
            { text: "Stewards", link: "/guide/concepts/stewards" },
          ],
        },
      ],
      "/architecture/": [
        {
          text: "Architecture",
          items: [
            { text: "Overview", link: "/architecture/overview" },
            { text: "Gateway Modules", link: "/architecture/gateways" },
            { text: "Memory Management", link: "/architecture/memory-architecture" },
            { text: "Zone Naming", link: "/architecture/zone-naming-conventions" },
            { text: "Level System", link: "/architecture/level-system-reference" },
            { text: "Viewer Architecture", link: "/architecture/viewer-architecture" },
            { text: "PRD Schema v2", link: "/architecture/prd-folder-tree-schema" },
            { text: "PRD Schema v1 (legacy)", link: "/architecture/prd-v1-folder-tree-schema" },
            { text: "Public Surface", link: "/architecture/public-surface" },
            { text: "PRD Write Concurrency", link: "/architecture/prd-write-concurrency" },
            { text: "Graview Projection", link: "/architecture/graview-projection" },
            { text: "Extensions", link: "/architecture/extensions" },
            { text: "Sidecar Connections", link: "/architecture/sidecar-connections" },
          ],
        },
        {
          text: "Languages",
          collapsed: true,
          items: [
            { text: "Multi-Language Architecture", link: "/architecture/multi-language-architecture" },
            { text: "Go Integration", link: "/architecture/go-integration" },
            { text: "Go Zone Detection", link: "/architecture/go-zone-detection" },
          ],
        },
        {
          text: "Roadmap",
          collapsed: true,
          items: [
            { text: "PRD Steward Vision", link: "/architecture/prd-steward-vision" },
            { text: "Level Refactor Plan", link: "/process/level-refactor-and-steward-plan" },
          ],
        },
        {
          text: "Technical Reference",
          collapsed: true,
          items: [
            { text: "Process Lifecycle", link: "/analysis/process-lifecycle-audit" },
            { text: "Signal Handling", link: "/analysis/signal-handling-audit" },
            { text: "Prompt Token Baseline", link: "/analysis/prompt-token-baseline" },
            { text: "Quick Review Trials", link: "/analysis/quick-review-trials" },
            { text: "Memory OS Behavior", link: "/process/memory-os-behavior" },
            { text: "Install Path Validation", link: "/process/install-path-validation" },
            { text: "CodeQL Triage (Oct 2026)", link: "/process/codeql-triage-2026-10" },
          ],
        },
      ],
      "/packages/": [
        {
          text: "Packages",
          items: [
            { text: "Overview", link: "/packages/overview" },
            { text: "SourceVision", link: "/packages/sourcevision" },
            { text: "Analysis Deep Dive", link: "/packages/sourcevision-analysis" },
            { text: "Rex", link: "/packages/rex" },
            { text: "Hench", link: "/packages/hench" },
            { text: "LLM Client", link: "/packages/llm-client" },
            { text: "Web Dashboard", link: "/packages/web" },
          ],
        },
      ],
      "/extensions/": [
        {
          text: "Extensions",
          items: [
            { text: "Overview", link: "/extensions/" },
            { text: "Minimal Example", link: "/extensions/example" },
            { text: "Manifest", link: "/extensions/manifest" },
            { text: "Environment", link: "/extensions/environment" },
            { text: "Hub and API", link: "/extensions/hub-api" },
            { text: "Consent", link: "/extensions/consent" },
            { text: "Config", link: "/extensions/config" },
            { text: "Versioning", link: "/extensions/versioning" },
          ],
        },
      ],
      "/archive/": [
        {
          text: "Archive",
          items: [{ text: "Overview", link: "/archive/" }],
        },
      ],
      "/contributing/": [
        {
          text: "Contributing",
          items: [
            { text: "Testing Conventions", link: "/contributing/testing" },
            { text: "Package Guidelines", link: "/contributing/package-guidelines" },
            { text: "Enforcement Map", link: "/contributing/enforcement" },
          ],
        },
        {
          text: "Implementation Reference",
          collapsed: true,
          items: [
            { text: "Web Zone Governance", link: "/contributing/web-zone-governance" },
            { text: "Resource Allocation", link: "/contributing/resource-allocation-reference" },
            { text: "Memory System Risks", link: "/contributing/memory-system-risks" },
            { text: "Memory Improvements", link: "/contributing/memory-system-improvements" },
            { text: "Refresh Memory Analysis", link: "/contributing/refresh-memory-analysis" },
            { text: "Smart Add Dedup", link: "/contributing/smart-add-duplicate-detection" },
            { text: "Accessibility", link: "/accessibility" },
            { text: "CLI ↔ Dashboard Coverage", link: "/cli-ui-gap" },
          ],
        },
      ],
    },

    socialLinks: [
      { icon: "github", link: "https://github.com/en-dash-consulting/n-dx" },
    ],

    search: {
      provider: "local",
    },

    editLink: {
      pattern: "https://github.com/en-dash-consulting/n-dx/edit/main/docs/:path",
      text: "Edit this page on GitHub",
    },

    footer: {
      message: "Released under the Elastic License 2.0.",
      copyright: "Copyright 2025-2026 En Dash Consulting",
    },
  },
});
