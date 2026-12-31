import { useCallback, useState, useEffect } from 'react';
import { readPageScroll } from '../lib/pageScroll.js';

/** @typedef {{ scrollY: number, height: number, layoutVersion: number }} Viewport */

// Where the page is scrolled to, also while a dialog holds it, and the window's height, as the page draws
// each frame, and a function that reads them right away: for a change that scrolls the page and has to
// draw it there.
/** @param {Viewport} [expected] Where it will be once this has rendered for the first time, when it is not where it is now. */
function useWindowViewport(expected) {
  const [viewport, setViewport] = useState(
    () =>
      expected ?? {
        scrollY: typeof window === 'undefined' ? 0 : readPageScroll(),
        height: typeof window === 'undefined' ? 0 : window.innerHeight,
        layoutVersion: 0,
      },
  );

  const refreshViewport = useCallback(() => {
    setViewport((current) => ({ ...current, scrollY: readPageScroll(), height: window.innerHeight }));
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return undefined;
    }

    let frameId = 0;
    /** @type {ResizeObserver | null} */
    let resizeObserver = null;
    let pendingForce = false;

    const updateViewport = () => {
      const force = pendingForce;
      frameId = 0;
      pendingForce = false;
      setViewport((current) => {
        const next = {
          scrollY: readPageScroll(),
          height: window.innerHeight,
          layoutVersion: force ? current.layoutVersion + 1 : current.layoutVersion,
        };

        if (
          current.scrollY === next.scrollY &&
          current.height === next.height &&
          current.layoutVersion === next.layoutVersion
        ) {
          return current;
        }

        return next;
      });
    };

    // Also the scroll and resize listener, which passes its event as `force`: an event counts as
    // forcing, so scrolling and resizing re-read the layout too.
    /** @param {boolean | Event} [force] */
    const scheduleUpdate = (force = false) => {
      if (force) {
        pendingForce = true;
      }

      if (!frameId) {
        frameId = window.requestAnimationFrame(updateViewport);
      }
    };

    const handleToggle = () => {
      scheduleUpdate(true);
    };

    scheduleUpdate();
    window.addEventListener('scroll', scheduleUpdate, { passive: true });
    window.addEventListener('resize', scheduleUpdate);
    document.addEventListener('toggle', handleToggle, true);

    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        scheduleUpdate(true);
      });
      resizeObserver.observe(document.body);
      resizeObserver.observe(document.documentElement);
    }

    return () => {
      if (frameId) {
        window.cancelAnimationFrame(frameId);
      }

      window.removeEventListener('scroll', scheduleUpdate);
      window.removeEventListener('resize', scheduleUpdate);
      document.removeEventListener('toggle', handleToggle, true);
      resizeObserver?.disconnect();
    };
  }, []);

  return { viewport, refreshViewport };
}

export default useWindowViewport;
