"use client";

import { cn } from "@/lib/cn";
import { type ImgHTMLAttributes, useCallback, useState } from "react";

/** An <img> that fades in once its pixels have arrived instead of popping into place. */
export function FadeImage({
  alt = "",
  className,
  src,
  onLoad,
  onError,
  ...props
}: ImgHTMLAttributes<HTMLImageElement>) {
  const key = typeof src === "string" ? src : "";
  const [loadedKey, setLoadedKey] = useState<string | undefined>();

  const ref = useCallback(
    (image: HTMLImageElement | null) => {
      if (image?.complete && image.naturalWidth > 0) setLoadedKey(key);
    },
    [key],
  );

  return (
    <img
      {...props}
      ref={ref}
      src={src}
      alt={alt}
      data-loaded={loadedKey === key}
      className={cn("easel-img", className)}
      onLoad={(e) => {
        setLoadedKey(key);
        onLoad?.(e);
      }}
      onError={(e) => {
        setLoadedKey(key);
        onError?.(e);
      }}
    />
  );
}
