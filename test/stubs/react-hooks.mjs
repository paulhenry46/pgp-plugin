// The webmail supplies React. This harness exposes the hook's callbacks at
// their initial state; rendering, effects and rerenders are outside these tests.
export default {
  useState: (initial) => [initial, () => {}],
  useRef: (initial) => ({ current: initial }),
  useCallback: (callback) => callback,
  useEffect() {},
};
