function linkedInResultsScope(raw) {
  const url = new URL(raw);
  // Card clicks rewrite selection and attribution without changing the results page.
  for (const key of ['currentJobId', 'eBP', 'refId', 'trackingId', 'referralSearchId', 'origin', 'trk', 'trkInfo', 'lipi']) {
    url.searchParams.delete(key);
  }
  url.searchParams.sort();
  url.hash = '';
  return url.href;
}

if (typeof module !== 'undefined') module.exports = linkedInResultsScope;
