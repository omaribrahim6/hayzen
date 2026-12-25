import { type CxOptions, cx } from "class-variance-authority";
import { extendTailwindMerge } from "tailwind-merge";

// From t3code apps/web/src/lib/utils.ts (MIT). Registers text-2xs so tailwind-merge treats it as a size, not a colour.
const twMerge = extendTailwindMerge({
  extend: {
    theme: { text: ["2xs"] },
  },
});

export function cn(...inputs: CxOptions) {
  return twMerge(cx(inputs));
}

export function isMacPlatform(platform: string): boolean {
  return /mac|iphone|ipad|ipod/i.test(platform);
}
