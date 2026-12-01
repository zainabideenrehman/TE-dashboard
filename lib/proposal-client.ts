// Status polling is observational. A failed refresh must never prevent the
// writer from starting, or turn a successfully saved draft into an error.
export async function runProposalWriter<T>(start: () => Promise<T>, refresh: () => Promise<unknown>, onRefreshError: (error: unknown) => void): Promise<T> {
  const result = start();
  void refresh().catch(onRefreshError);
  return result;
}
