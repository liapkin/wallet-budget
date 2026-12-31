import { scrollBackTo } from './scroll-back';

describe('scrollBackTo', () => {
  let height: number;
  let to: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    vi.useFakeTimers();
    height = window.innerHeight;
    vi.spyOn(document.documentElement, 'scrollHeight', 'get').mockImplementation(() => height);
    to = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('waits until the page is tall enough', () => {
    scrollBackTo(500);
    vi.advanceTimersByTime(200);
    expect(to).not.toHaveBeenCalled();
    height += 600;
    vi.advanceTimersByTime(50);
    expect(to.mock.calls).toEqual([[0, 500]]);
  });

  it('leaves the page to a user who moves it first, and gives up on a page that stays short', () => {
    scrollBackTo(500);
    window.dispatchEvent(new Event('touchstart'));
    vi.advanceTimersByTime(3000);
    expect(to).not.toHaveBeenCalled();
    scrollBackTo(500);
    vi.advanceTimersByTime(3000);
    expect(to).toHaveBeenCalledTimes(1);
  });
});
