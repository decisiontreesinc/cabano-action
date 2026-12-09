import { setFailed } from './github.js';
import { runAction } from './runner.js';

runAction().catch((err) => {
  setFailed(err?.message || String(err));
});
