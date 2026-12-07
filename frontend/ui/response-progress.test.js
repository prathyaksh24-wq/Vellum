import {test, expect} from 'vitest';
import '../../design/Velllum/uploads/components/response-progress.js';

const compacting = {id: 'compaction-1', type: 'context_compacting', name: 'conversation_context',
  label: 'Compacting context', status: 'in_progress'};

test('automatic compaction shows as one live row that completes in place', () => {
  const {workItems, workLabel} = window.VellumUI;
  const live = workItems({activity: [compacting]});
  expect(live).toHaveLength(1);
  expect(workLabel(live[0])).toBe('Compacting context');

  const done = workItems({activity: [compacting, {...compacting, type: 'context_compacted', status: 'completed',
    label: 'Compacted context · 12 earlier messages summarized'}]});
  expect(done).toHaveLength(1);
  expect(workLabel(done[0])).toBe('Compacted context · 12 earlier messages summarized');
});

test('routine context preparation stays out of the progress list', () => {
  const rows = window.VellumUI.workItems({activity: [
    {id: 'context-1', type: 'context_preparing', status: 'in_progress', label: 'Preparing conversation context'},
    {id: 'context-1', type: 'context_ready', status: 'completed', label: 'Conversation context ready'}]});
  expect(rows).toHaveLength(0);
});

test('says Thinking only when there is thinking to read', () => {
  const {responseProgress} = window.VellumUI;
  const live = extra => responseProgress({streaming: true, responseStatus: 'in_progress', activity: [
    {id: 'context-1', type: 'context_ready', status: 'completed', at: 1}, ...extra]}).label;
  const thought = detail => ({id: 'r', type: 'model_reasoning', status: 'in_progress', at: 2, detail});
  expect(live([])).toBe('Preparing reply');
  expect(live([thought('')])).toBe('Preparing reply');
  expect(live([thought('The user wants')])).toBe('Thinking');
});

function chatBox() {
  const box = document.createElement('div');
  Object.defineProperties(box, {scrollHeight: {value: 1000, writable: true}, clientHeight: {value: 400}});
  let top = 600;
  Object.defineProperty(box, 'scrollTop', {get: () => top, set: v => {top = Math.min(v, box.scrollHeight - 400);}});
  const moveTo = v => {top = v; box.dispatchEvent(new Event('scroll'));};
  return {box, moveTo};
}

test('the smallest scroll up stops following, and the bottom resumes it', () => {
  const {box, moveTo} = chatBox(), follower = window.VellumUI.chatFollower(box);
  expect(window.VellumUI.chatFollower(box)).toBe(follower);
  follower.toBottom();
  moveTo(594);
  expect(follower.following).toBe(false);
  box.scrollHeight = 1400;
  moveTo(800);  // reading downward, still above the newest text
  expect(follower.following).toBe(false);
  moveTo(990);
  expect(follower.following).toBe(true);
});

test('a wheel tick up stops following before the page has moved', () => {
  const {box} = chatBox(), follower = window.VellumUI.chatFollower(box);
  box.dispatchEvent(new WheelEvent('wheel', {deltaY: -3}));
  expect(follower.following).toBe(false);
});
