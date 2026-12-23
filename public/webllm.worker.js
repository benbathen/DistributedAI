import {WebWorkerMLCEngineHandler} from '/vendor/web-llm/index.js';

const handler = new WebWorkerMLCEngineHandler();

self.onmessage = (msg) => {
  handler.onmessage(msg);
};
