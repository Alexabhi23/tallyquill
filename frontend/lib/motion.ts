'use client';

import { useCallback, useRef } from 'react';
import {
  useMotionValue,
  useReducedMotion,
  useSpring,
  type Transition,
  type Variants,
} from 'framer-motion';

export const spring: Transition = {
  type: 'spring',
  stiffness: 300,
  damping: 15,
};

export const springSoft: Transition = {
  type: 'spring',
  stiffness: 180,
  damping: 18,
};

export const stampVariants: Variants = {
  hidden: {
    scale: 2.2,
    rotate: -12,
    opacity: 0,
  },
  visible: {
    scale: 1,
    rotate: -4,
    opacity: 1,
    transition: {
      type: 'spring',
      stiffness: 500,
      damping: 18,
    },
  },
};

export const stampVariantsReduced: Variants = {
  hidden: {
    scale: 1,
    rotate: -4,
    opacity: 0,
  },
  visible: {
    scale: 1,
    rotate: -4,
    opacity: 1,
    transition: { duration: 0.12 },
  },
};

export const staggerParent: Variants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: {
      staggerChildren: 0.08,
    },
  },
};

export const staggerChild: Variants = {
  hidden: { opacity: 0, y: 16 },
  visible: {
    opacity: 1,
    y: 0,
    transition: spring,
  },
};

export const staggerChildReduced: Variants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: { duration: 0.12 },
  },
};

const TILT_SPRING = { stiffness: 280, damping: 20 };

export function useTilt(maxDegrees = 8) {
  const ref = useRef<HTMLDivElement>(null);
  const prefersReduced = useReducedMotion();

  const rawRotateX = useMotionValue(0);
  const rawRotateY = useMotionValue(0);

  const rotateX = useSpring(rawRotateX, TILT_SPRING);
  const rotateY = useSpring(rawRotateY, TILT_SPRING);

  const onMouseMove = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (prefersReduced || !ref.current) return;
      const rect = ref.current.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;

      const relX = (e.clientX - rect.left) / rect.width - 0.5;
      const relY = (e.clientY - rect.top) / rect.height - 0.5;

      // Rotate Y follows horizontal pointer, Rotate X inverts vertical pointer
      rawRotateY.set(relX * 2 * maxDegrees);
      rawRotateX.set(-relY * 2 * maxDegrees);
    },
    [maxDegrees, prefersReduced, rawRotateX, rawRotateY],
  );

  const onMouseLeave = useCallback(() => {
    rawRotateX.set(0);
    rawRotateY.set(0);
  }, [rawRotateX, rawRotateY]);

  return {
    ref,
    prefersReduced: Boolean(prefersReduced),
    style: prefersReduced
      ? {}
      : {
          transformPerspective: 800,
          rotateX,
          rotateY,
        },
    handlers: {
      onMouseMove,
      onMouseLeave,
    },
  };
}
