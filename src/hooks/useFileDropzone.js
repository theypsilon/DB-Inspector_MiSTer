import { useState, useRef, useEffect } from 'react';
import { isFileDragEvent } from '../lib/utils.js';
import { captureDrop } from '../lib/uploads.js';

/** @import { DragEvent } from 'react' */
/** @import { Drop } from '../lib/uploads.js' */

const DROP_PULSE_DURATION_MS = 560;

/**
 * Drag-and-drop state for the Upload card and the chooser of Compare: highlighted while files hover over
 * it, and a short pulse after a drop. What was dropped (see captureDrop) is handed to `onDrop`; text
 * dropped in a box inside is the box's.
 * @param {(drop: Drop) => unknown} onDrop
 */
function useFileDropzone(onDrop) {
  const dragDepthRef = useRef(0);
  const dropPulseTimeoutRef = useRef(0);
  const [isDragActive, setIsDragActive] = useState(false);
  const [isDropPulseActive, setIsDropPulseActive] = useState(false);

  useEffect(
    () => () => {
      if (dropPulseTimeoutRef.current) {
        window.clearTimeout(dropPulseTimeoutRef.current);
      }
    },
    [],
  );

  function triggerDropPulse() {
    setIsDropPulseActive(false);

    window.requestAnimationFrame(() => {
      setIsDropPulseActive(true);
    });

    if (dropPulseTimeoutRef.current) {
      window.clearTimeout(dropPulseTimeoutRef.current);
    }

    dropPulseTimeoutRef.current = window.setTimeout(() => {
      setIsDropPulseActive(false);
      dropPulseTimeoutRef.current = 0;
    }, DROP_PULSE_DURATION_MS);
  }

  /** @param {DragEvent<HTMLElement>} event */
  function handleDragEnter(event) {
    if (!isFileDragEvent(event)) {
      return;
    }

    event.preventDefault();
    dragDepthRef.current += 1;
    setIsDragActive(true);
  }

  /** @param {DragEvent<HTMLElement>} event */
  function handleDragOver(event) {
    if (!isFileDragEvent(event)) {
      return;
    }

    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';

    if (!isDragActive) {
      setIsDragActive(true);
    }
  }

  /** @param {DragEvent<HTMLElement>} event */
  function handleDragLeave(event) {
    if (!isFileDragEvent(event)) {
      return;
    }

    event.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);

    if (dragDepthRef.current === 0) {
      setIsDragActive(false);
    }
  }

  /** @param {DragEvent<HTMLElement>} event */
  function handleDrop(event) {
    if (!isFileDragEvent(event)) {
      return;
    }

    event.preventDefault();
    dragDepthRef.current = 0;
    setIsDragActive(false);
    triggerDropPulse();
    void onDrop(captureDrop(event.dataTransfer));
  }

  return {
    isDragActive,
    isDropPulseActive,
    dropzoneProps: {
      onDragEnter: handleDragEnter,
      onDragOver: handleDragOver,
      onDragLeave: handleDragLeave,
      onDrop: handleDrop,
    },
  };
}

export default useFileDropzone;


/** @typedef {ReturnType<typeof useFileDropzone>} Dropzone */
