import type { PaperclipPluginManifestV1 } from "@paperclipai/plugin-sdk";

const manifest: PaperclipPluginManifestV1 = {
  id: "agilewebbr.subscriptions",
  apiVersion: 1,
  version: "0.1.0",
  displayName: "Subscriptions",
  description: "Track fixed monthly subscription costs alongside Paperclip inference spending.",
  author: "Agileweb <contato@agileweb.com.br>",
  categories: ["ui"],
  capabilities: [
    "ui.page.register",
    "ui.sidebar.register",
    "ui.dashboardWidget.register",
    "plugin.state.read",
    "plugin.state.write",
    "finance.events.write",
  ],
  entrypoints: {
    worker: "./dist/worker.js",
    ui: "./dist/ui",
  },
  ui: {
    slots: [
      {
        type: "page",
        id: "subscriptions-page",
        displayName: "Subscriptions",
        exportName: "SubscriptionsPage",
        routePath: "subscriptions",
      },
      {
        type: "sidebar",
        id: "subscriptions-sidebar-link",
        displayName: "Subscriptions",
        exportName: "SubscriptionsSidebarItem",
      },
      {
        type: "dashboardWidget",
        id: "subscriptions-widget",
        displayName: "Subscription Costs",
        exportName: "SubscriptionsWidget",
      },
    ],
  },
};

export default manifest;
