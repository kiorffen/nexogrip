import React from "react";

interface LogoProps {
  size?: number;
  withTile?: boolean;
}

/** 方案 1：精密卡爪（Precision Grip）纯矢量哑光组件，随当前主题 CSS 变量自适应 */
export const Logo: React.FC<LogoProps> = ({ size = 20, withTile = false }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 100 100"
    fill="none"
    aria-label="NexoGrip Logo"
    className="shrink-0"
  >
    {withTile && (
      <rect
        x="2"
        y="2"
        width="96"
        height="96"
        rx="22"
        fill="var(--logo-tile)"
        stroke="var(--logo-border)"
        strokeWidth="2.5"
      />
    )}
    <path
      d="M32 24 H20 V76 H32"
      stroke="var(--logo-primary)"
      strokeWidth="8.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M68 24 H80 V76 H68"
      stroke="var(--logo-primary)"
      strokeWidth="8.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <rect x="33" y="29" width="34" height="10" rx="5" fill="var(--logo-accent)" />
    <rect x="33" y="45" width="34" height="10" rx="5" fill="var(--logo-primary)" />
    <rect x="33" y="61" width="34" height="10" rx="5" fill="var(--logo-muted)" />
  </svg>
);
