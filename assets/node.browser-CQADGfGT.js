import { aH as o, __tla as __tla_0 } from "./aiAgent-r8ZpTCd9.js";
let a, s;
let __tla = Promise.all([
  (() => {
    try {
      return __tla_0;
    } catch {
    }
  })()
]).then(async () => {
  function n(e) {
    return new Proxy({}, {
      get(i, t) {
        if (typeof t != "symbol") throw new o(`\`${e}.${t}\` is not available in this environment; it needs a Node.js-compatible runtime`);
      }
    });
  }
  a = n("fs");
  s = n("path");
});
export {
  __tla,
  a as fs,
  s as path
};
