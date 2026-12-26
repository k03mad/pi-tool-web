import {parentPort, workerData} from 'node:worker_threads';

import {Defuddle as defuddle} from 'defuddle/node';
import {parseHTML} from 'linkedom';

const {source, base} = workerData;

const {content, title} = await defuddle(parseHTML(source).document, base, {
    markdown: true,
    useAsync: false,
});

parentPort.postMessage({content, title}, []);
