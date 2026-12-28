import { aH as s, __tla as __tla_0 } from "./aiAgent-r8ZpTCd9.js";
import { aI as B, aJ as R, __tla as __tla_1 } from "./aiAgent-r8ZpTCd9.js";
let h, T, u, a, c, l, m, d, y, p, E, f, b, _, M, S;
let __tla = Promise.all([
  (() => {
    try {
      return __tla_0;
    } catch {
    }
  })(),
  (() => {
    try {
      return __tla_1;
    } catch {
    }
  })()
]).then(async () => {
  function e(o) {
    throw new s(`${o} requires Node.js or a Node-compatible runtime`);
  }
  a = 3e4;
  u = ".anthropic-memory-store";
  c = (() => {
    class o extends s {
      constructor(t, n) {
        super(t), n !== void 0 && (this.cause = n);
      }
    }
    return o._errorName = "SessionMemoryError", o;
  })();
  l = class {
    constructor(r, t) {
      e("SessionMemoryStores");
    }
    get roots() {
      return e("SessionMemoryStores");
    }
    get readOnlyRoots() {
      return e("SessionMemoryStores");
    }
    download(r) {
      return e("SessionMemoryStores");
    }
    finish() {
      return e("SessionMemoryStores");
    }
    syncAll(r) {
      return e("SessionMemoryStores");
    }
    syncIfDue() {
      return e("SessionMemoryStores");
    }
    flushWrites(r) {
      return e("SessionMemoryStores");
    }
    dispose() {
      return e("SessionMemoryStores");
    }
  };
  S = function(o) {
    return e("setupSkills");
  };
  _ = function(o, r) {
    return e("extractSkillArchive");
  };
  m = function(o) {
    return e("betaAgentToolset20260401");
  };
  M = function(o, r) {
    return e("resolvePath");
  };
  T = (() => {
    class o extends s {
      constructor(t) {
        super(`bash command timed out after ${t}ms`), this.timeoutMs = t;
      }
    }
    return o._errorName = "BashTimeoutError", o;
  })();
  h = class {
    constructor(r, t) {
      e("BashSession");
    }
    get closed() {
      return e("BashSession");
    }
    exec(r, t = {}) {
      return e("BashSession");
    }
    close() {
      e("BashSession");
    }
  };
  d = function(o) {
    return e("betaBashTool");
  };
  f = function(o) {
    return e("betaReadTool");
  };
  b = function(o) {
    return e("betaWriteTool");
  };
  y = function(o) {
    return e("betaEditTool");
  };
  p = function(o) {
    return e("betaGlobTool");
  };
  E = function(o) {
    return e("betaGrepTool");
  };
});
export {
  h as BashSession,
  T as BashTimeoutError,
  B as DEFAULT_MEMORY_SYNC_INTERVAL_MS,
  u as MARKER_PATH,
  a as MEMORY_FLUSH_TIMEOUT_MS,
  R as MIN_MEMORY_SYNC_INTERVAL_MS,
  c as SessionMemoryError,
  l as SessionMemoryStores,
  __tla,
  m as betaAgentToolset20260401,
  d as betaBashTool,
  y as betaEditTool,
  p as betaGlobTool,
  E as betaGrepTool,
  f as betaReadTool,
  b as betaWriteTool,
  _ as extractSkillArchive,
  M as resolvePath,
  S as setupSkills
};
