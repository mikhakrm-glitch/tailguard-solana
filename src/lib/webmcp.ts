"use client";

export interface WebMcpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  execute: (args: Record<string, unknown>) => Promise<unknown>;
}

interface ModelContextLike {
  registerTool?: (tool: WebMcpToolDefinition) => void;
  unregisterTool?: (name: string) => void;
}

declare global {
  interface Document {
    modelContext?: ModelContextLike;
  }
  interface Navigator {
    modelContext?: ModelContextLike;
  }
}

export function getBrowserModelContext(): {
  ctx: ModelContextLike | null;
  source: "document.modelContext" | "navigator.modelContext" | "unavailable";
} {
  if (typeof window === "undefined") {
    return { ctx: null, source: "unavailable" };
  }
  if (typeof document !== "undefined" && document.modelContext?.registerTool) {
    return { ctx: document.modelContext, source: "document.modelContext" };
  }
  if (typeof navigator !== "undefined" && navigator.modelContext?.registerTool) {
    return { ctx: navigator.modelContext, source: "navigator.modelContext" };
  }
  return { ctx: null, source: "unavailable" };
}

/**
 * Registers TailGuard's imperative WebMCP tools on document.modelContext / navigator.modelContext
 * with clean teardown on component unmount.
 */
export function registerTailGuardWebMcpTools(tools: WebMcpToolDefinition[]): {
  active: boolean;
  source: "document.modelContext" | "navigator.modelContext" | "unavailable";
  cleanup: () => void;
} {
  const { ctx, source } = getBrowserModelContext();
  if (!ctx?.registerTool) {
    return { active: false, source, cleanup: () => {} };
  }

  const registered: string[] = [];
  for (const tool of tools) {
    try {
      ctx.registerTool(tool);
      registered.push(tool.name);
    } catch {
      // Ignore duplicate registration across HMR/strict-mode re-renders
    }
  }

  return {
    active: registered.length > 0,
    source,
    cleanup: () => {
      if (!ctx.unregisterTool) return;
      for (const name of registered) {
        try {
          ctx.unregisterTool(name);
        } catch {
          // Safe teardown
        }
      }
    },
  };
}
