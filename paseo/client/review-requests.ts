type ReviewRequest = { path?: string };

const requests = new Map<string, ReviewRequest>();
const listeners = new Set<() => void>();

export function requestKey(hostId: string, agentId: string) {
  return JSON.stringify([hostId, agentId]);
}

export function enqueueReview(key: string, request: ReviewRequest) {
  requests.set(key, request);
  for (const notify of listeners) notify();
}

export function pendingReview(key: string) {
  return requests.get(key);
}

export function takeReview(key: string, request: ReviewRequest) {
  if (requests.get(key) !== request) return false;
  requests.delete(key);
  for (const notify of listeners) notify();
  return true;
}

export function subscribeToReviewRequests(notify: () => void) {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
}

export function clearReviewRequests() {
  requests.clear();
  listeners.clear();
}
