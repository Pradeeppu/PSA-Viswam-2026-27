import { useEffect, useRef, useState } from 'react';

// Animates a number from its previous value to `value` (about 0.6 s, eased).
// Jumps straight there when the user prefers reduced motion.
export default function useCountUp(value, duration = 600) {
    const [shown, setShown] = useState(value);
    const from = useRef(value);

    useEffect(() => {
        const start = from.current;
        const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        if (start === value || reduce) {
            from.current = value;
            setShown(value);
            return undefined;
        }
        let frame;
        const t0 = performance.now();
        const step = (now) => {
            const t = Math.min(1, (now - t0) / duration);
            const eased = 1 - Math.pow(1 - t, 3);
            setShown(Math.round(start + (value - start) * eased));
            if (t < 1) frame = requestAnimationFrame(step);
            else from.current = value;
        };
        frame = requestAnimationFrame(step);
        return () => {
            cancelAnimationFrame(frame);
            from.current = value;
        };
    }, [value, duration]);

    return shown;
}
