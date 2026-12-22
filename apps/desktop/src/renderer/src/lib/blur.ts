import { createContext, useContext } from 'react';

/**
 * Blur private details: a screen-only switch for taking screenshots. Elements marked `private` are drawn as
 * blurred discs (see app.css), so their characters never reach the screen. Nothing is changed or saved.
 */
export const BlurContext = createContext(false);

/** True while private details are blurred, so a component can also leave out tooltips that would show them. */
export const useBlur = () => useContext(BlurContext);
