'use client';

import React from 'react';
import { motion } from 'framer-motion';
import { useTilt } from '@/lib/motion';
import { Card, type CardProps } from '@/components/ui/Card';

export interface TiltCardProps extends CardProps {
  maxTilt?: number;
}

export function TiltCard({
  maxTilt = 6,
  tape = false,
  padding = 'md',
  className = '',
  children,
  ...props
}: TiltCardProps) {
  const { ref, style, handlers } = useTilt(maxTilt);

  return (
    <motion.div
      ref={ref}
      style={style}
      {...handlers}
      className="will-change-transform"
    >
      <Card
        tape={tape}
        padding={padding}
        className={className}
        {...props}
      >
        {children}
      </Card>
    </motion.div>
  );
}
