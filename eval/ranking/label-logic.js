// Pure logic for label.html, kept separate so it can be tested in Node.
// Classic script (no modules) so label.html works opened straight from disk.
(function (root) {
  const LABELS = ['ask', 'maybe', 'no'];

  function hash(s) {
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return h.toString(16);
  }

  /** Identifies one candidates file: its timestamp and every target/friend id in it. */
  function datasetKey(data) {
    const ids = data.targets.map((t) => t.target_id + ':' + t.candidates.map((c) => c.friend_id).join(',')).join('|');
    return hash(String(data.generated_at || '') + '#' + ids);
  }

  /** Progress is kept per dataset and per labeller, so labels never leak between sessions. */
  function storageKey(dataset, labeler) {
    return 'stanos-labels-v2:' + dataset + ':' + String(labeler).trim().toLowerCase();
  }

  const key = (t, f) => t + '|' + f;

  function counts(data, labels) {
    const total = data.targets.reduce((s, t) => s + t.candidates.length, 0);
    const done = data.targets.reduce((s, t) => s + t.candidates.filter((c) => LABELS.includes(labels[key(t.target_id, c.friend_id)])).length, 0);
    return { total, done };
  }

  function isComplete(data, labels) {
    const c = counts(data, labels);
    return c.total > 0 && c.done === c.total;
  }

  /** The labels file. Refuses to build one with any candidate unlabelled. */
  function buildOutput(data, labels, labeler, now) {
    if (!isComplete(data, labels)) throw new Error('Label every candidate before downloading.');
    const c = counts(data, labels);
    return {
      labelled_at: (now || new Date()).toISOString(),
      labeler: String(labeler).trim(),
      dataset: datasetKey(data),
      complete: true,
      candidate_count: c.total,
      targets: data.targets.map((t) => ({
        target_id: t.target_id,
        target_name: t.target_name,
        candidates: t.candidates.map((cand) => Object.assign({}, cand, { label: labels[key(t.target_id, cand.friend_id)] })),
      })),
    };
  }

  root.LabelLogic = { LABELS, datasetKey, storageKey, key, counts, isComplete, buildOutput };
})(typeof globalThis !== 'undefined' ? globalThis : this);
