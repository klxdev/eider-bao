import { parentPort, threadId } from 'node:worker_threads';
import { route } from '@deliveries/routing';
import type { Point, Route, Stop } from '@deliveries/schema';

export interface Task { depot: Point; stops: Stop[] }
export interface Answer { thread: number; route: Route }

parentPort!.on('message', ({ depot, stops }: Task) => {
  parentPort!.postMessage({ thread: threadId, route: route(depot, stops) } satisfies Answer);
});
