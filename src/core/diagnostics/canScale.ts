/** The d-scales a can takes (core/diagnostics/canLines.ts), as its box takes them and a project file may hold them: strictly between these. */
export const CAN_SCALE_RANGE = { min: 0.9, max: 1.1 } as const;

/** Whether a d-scale is one the box takes. */
export const canScaleAccepted = (s: number): boolean => Number.isFinite(s) && s > CAN_SCALE_RANGE.min && s < CAN_SCALE_RANGE.max;
