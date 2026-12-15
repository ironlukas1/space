import { useEffect, useState } from "react";

const QUERY = "(max-width: 767px)";

export function isMobile(): boolean {
  return typeof window !== "undefined" && window.matchMedia(QUERY).matches;
}

export function useMobile(): boolean {
  const [mobile, setMobile] = useState(isMobile);
  useEffect(() => {
    const mq = window.matchMedia(QUERY);
    const onChange = () => setMobile(mq.matches);
    onChange();
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return mobile;
}
