(function (root) {
  const decisions = ['suitable', 'rejected', 'deferred'];
  function createJournal(value) {
    if (value?.version !== 1) return { version: 1, observationVersion: 2, order: [], jobs: {} };
    // Earlier development builds searched whole-panel prose for Applied.
    // These observations cannot be trusted; decisions and confirmed successes survive.
    if (value.observationVersion !== 2) {
      Object.values(value.jobs).forEach((job) => { job.linkedin = { applied: 'unknown', dismissed: 'unknown' }; });
      value.observationVersion = 2;
    }
    return value;
  }
  function entry(journal, jobId) {
    if (!/^\d+$/.test(jobId)) throw new Error('Invalid jobId');
    if (!journal.jobs[jobId]) {
      journal.order.push(jobId);
      journal.jobs[jobId] = { jobId, descriptionRead: false, decision: null, reason: '',
        submitted: false, sheetsConfirmed: false, linkedin: { applied: 'unknown', dismissed: 'unknown' }, operations: {} };
    }
    return journal.jobs[jobId];
  }
  function status(job) {
    return job.sheetsConfirmed ? 'sheets_confirmed' : job.submitted ? 'submitted' : job.decision || (job.descriptionRead ? 'description_read' : 'unseen');
  }
  function observe(journal, result, tabId) {
    for (const card of result.jobs || (result.jobId ? [result] : [])) {
      const job = entry(journal, card.jobId);
      job.tabId = tabId;
      if (card.position != null) job.position = card.position;
      for (const key of ['applied', 'dismissed']) if (typeof card[key] === 'boolean' || card[key] === 'unknown') job.linkedin[key] = card[key];
      if (result.ok && card.descriptionComplete && card.description) job.descriptionRead = true;
    }
  }
  function update(journal, args) {
    const job = entry(journal, args.jobId);
    if (decisions.includes(args.status)) {
      if (!args.reason?.trim()) throw new Error('Agent decision reason required');
      if (!job.descriptionRead) throw new Error('Read full description before evaluation');
      job.decision = args.status; job.reason = args.reason;
    } else if (args.status === 'submitted') {
      if (!args.evidence?.trim()) throw new Error('Explicit submission confirmation required');
      job.submitted = true; job.submissionEvidence = args.evidence;
    } else throw new Error('Only agent decisions or explicitly confirmed submitted may be updated');
    return job;
  }
  function compactResult(result, includeApplied = false) {
    if (!result?.ok || !Array.isArray(result.jobs)) return result;
    const isApplied = (job) => job.applied === true || job.linkedin?.applied === true;
    const appliedCount = result.jobs.filter(isApplied).length;
    const jobs = includeApplied ? result.jobs : result.jobs.filter((job) => !isApplied(job));
    return { ...result, jobs, scannedCount: result.jobs.length, returnedCount: jobs.length,
      skippedApplied: includeApplied ? 0 : appliedCount };
  }
  function read(journal, jobId, includeApplied = false) {
    const jobs = (jobId ? [journal.jobs[jobId]].filter(Boolean) : journal.order.map((id) => journal.jobs[id]));
    return compactResult({ ok: true, jobs: jobs.map((job) => ({ ...job, status: status(job) })),
      firstUnreviewed: journal.order.find((id) => { const job = journal.jobs[id]; return !job.decision && !job.submitted && !job.sheetsConfirmed && job.linkedin.applied !== true; }) || null }, Boolean(jobId) || includeApplied);
  }
  function importMarkdown(journal, markdown) {
    // Explicit table rows only; never infer success from prose or an Apply link.
    const records = [];
    for (const line of markdown.split(/\r?\n/)) {
      const cells = line.split('|').map((cell) => cell.trim());
      if (cells.length < 4) continue;
      const id = cells[1].match(/^(\d+)$/)?.[1] || cells[1].match(/linkedin\.com\/jobs\/view\/(\d+)/)?.[1];
      const state = cells[2];
      if (!id || !['unseen', 'description_read', ...decisions, 'submitted', 'sheets_confirmed'].includes(state)) continue;
      if (['submitted', 'sheets_confirmed'].includes(state) && !cells[3]) continue;
      records.push({ id, state, reason: cells[3] });
    }
    if (!records.length) throw new Error('No recognized rows: | jobId or LinkedIn URL | status | reason/evidence |');
    for (const { id, state, reason } of records) {
      const job = entry(journal, id);
      if (state === 'description_read' || decisions.includes(state)) job.descriptionRead = true;
      if (decisions.includes(state) && !job.decision) { job.decision = state; job.reason = reason; }
      if (state === 'submitted') { job.submitted = true; job.submissionEvidence = `Imported known history: ${reason}`; }
      if (state === 'sheets_confirmed') { job.sheetsConfirmed = true; job.sheetsEvidence = `Imported known To Sheets success: ${reason}`; }
      job.imported = true;
    }
    return { ok: true, imported: records.length };
  }
  const api = { createJournal, entry, observe, update, read, compactResult, importMarkdown };
  if (typeof module !== 'undefined') module.exports = api; else root.LjtcJournal = api;
})(globalThis);
