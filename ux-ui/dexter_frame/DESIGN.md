---
name: Dexter Frame
colors:
  surface: '#131313'
  surface-dim: '#131313'
  surface-bright: '#3a3939'
  surface-container-lowest: '#0e0e0e'
  surface-container-low: '#1c1b1b'
  surface-container: '#201f1f'
  surface-container-high: '#2a2a2a'
  surface-container-highest: '#353534'
  on-surface: '#e5e2e1'
  on-surface-variant: '#c5c5d9'
  inverse-surface: '#e5e2e1'
  inverse-on-surface: '#313030'
  outline: '#8f8fa2'
  outline-variant: '#444656'
  surface-tint: '#bdc2ff'
  primary: '#bdc2ff'
  on-primary: '#00149e'
  primary-container: '#3e52ff'
  on-primary-container: '#e9e9ff'
  inverse-primary: '#2f44f4'
  secondary: '#ddb7ff'
  on-secondary: '#490080'
  secondary-container: '#6f00be'
  on-secondary-container: '#d6a9ff'
  tertiary: '#ffb59c'
  on-tertiary: '#5c1a00'
  tertiary-container: '#bd3e00'
  on-tertiary-container: '#ffe5dd'
  error: '#ffb4ab'
  on-error: '#690005'
  error-container: '#93000a'
  on-error-container: '#ffdad6'
  primary-fixed: '#dfe0ff'
  primary-fixed-dim: '#bdc2ff'
  on-primary-fixed: '#000965'
  on-primary-fixed-variant: '#0020dc'
  secondary-fixed: '#f0dbff'
  secondary-fixed-dim: '#ddb7ff'
  on-secondary-fixed: '#2c0051'
  on-secondary-fixed-variant: '#6900b3'
  tertiary-fixed: '#ffdbcf'
  tertiary-fixed-dim: '#ffb59c'
  on-tertiary-fixed: '#380c00'
  on-tertiary-fixed-variant: '#822800'
  background: '#131313'
  on-background: '#e5e2e1'
  surface-variant: '#353534'
typography:
  display-lg:
    fontFamily: Inter
    fontSize: 48px
    fontWeight: '700'
    lineHeight: 56px
    letterSpacing: -0.02em
  headline-md:
    fontFamily: Inter
    fontSize: 24px
    fontWeight: '600'
    lineHeight: 32px
    letterSpacing: -0.01em
  title-sm:
    fontFamily: Inter
    fontSize: 16px
    fontWeight: '600'
    lineHeight: 24px
  body-md:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: '400'
    lineHeight: 20px
  body-sm:
    fontFamily: Inter
    fontSize: 13px
    fontWeight: '400'
    lineHeight: 18px
  label-caps:
    fontFamily: Inter
    fontSize: 11px
    fontWeight: '700'
    lineHeight: 16px
    letterSpacing: 0.05em
  mono-code:
    fontFamily: JetBrains Mono
    fontSize: 12px
    fontWeight: '400'
    lineHeight: 16px
rounded:
  sm: 0.125rem
  DEFAULT: 0.25rem
  md: 0.375rem
  lg: 0.5rem
  xl: 0.75rem
  full: 9999px
spacing:
  base: 4px
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 48px
  panel-gutter: 2px
  sidebar-width: 240px
  toolbar-width: 56px
---

## Brand & Style
The design system is engineered for high-performance creative workflows, specifically tailored for a browser-based, offline-first video editor. The brand personality is **Powerful, Reliable, and Cutting-edge**, evoking the feeling of a high-fidelity workstation rather than a generic web application.

The design style is **Corporate Modern with a Precision-Oriented edge**. It prioritizes content-first architecture, utilizing a "Lights-Out" philosophy where the UI recedes into the background to let the video footage remain the focal point. The aesthetic is characterized by:
- **Minimalist Utility**: Every pixel serves a function, avoiding decorative clutter.
- **High-Density Information**: Tight spacing and condensed components to maximize screen real estate for timelines and preview monitors.
- **Technical Sophistication**: Subtle micro-interactions and sharp geometric shapes that signal professional-grade stability.

## Colors
The palette is rooted in a **Professional Dark Mode** to minimize ocular fatigue during long editing sessions. 

- **Primary (Electric Blue)**: Used for active states, the timeline playhead, primary CTAs, and selected track indicators.
- **Secondary (Cyber Purple)**: Reserved for AI-powered features, smart processing badges, and premium status indicators.
- **Neutrals**: A range of deep charcoals. The core workspace uses `#0F0F0F`, while panels and toolbars use `#1A1A1A` to create subtle depth.
- **Semantic Colors**: Success (Emerald), Warning (Amber), and Error (Crimson) are used with high saturation but small footprints to maintain the "pro-tool" look.

## Typography
We utilize **Inter** for its exceptional legibility at small sizes and its neutral, systematic appearance. **JetBrains Mono** is introduced for technical data points such as timecodes, frame rates, and file metadata to ensure character distinction (e.g., distinguishing '0' from 'O').

- **Headlines**: Used sparingly for project titles and dashboard headers.
- **Labels**: Capitalized small text for panel headers (e.g., "EFFECTS CONTROLS", "MEDIA POOL").
- **Mono**: Strictly for time-sensitive data and numerical input fields.

## Layout & Spacing
The system employs a **Fixed Grid with Panel-Based docking**. The layout mimics a desktop workstation with a 4px base unit.

- **Panel Gutters**: A tight 2px gap between panels creates a seamless, integrated feel while maintaining clear boundaries.
- **Toolbars**: Fixed 56px width on the left-hand side for primary navigation.
- **Timeline**: Occupies the bottom 30-40% of the viewport, scaling horizontally.
- **Reflow**: On smaller viewports (Tablets), secondary panels (Inspector/Media Pool) collapse into tabs to maintain the central Preview Monitor's aspect ratio.

## Elevation & Depth
In this design system, depth is communicated through **Tonal Layers** rather than heavy shadows. 

- **Level 0 (Background)**: The darkest surface (`#0A0A0A`) used for the application frame.
- **Level 1 (Panels)**: Elevated surfaces (`#1A1A1A`) for the timeline, inspector, and project bins.
- **Level 2 (Active/Hover)**: Subtle lifting using light-gray inner borders (`1px solid #2E2E2E`) rather than dropshadows.
- **Modals/Popovers**: These use a high-contrast stroke and a deep 20% opacity black backdrop blur to isolate the tool from the workspace.

## Shapes
The shape language is **Soft-Geometric**. We use a 4px (0.25rem) radius for standard UI elements like buttons and input fields to maintain a professional, "machined" look. 

- **Full Rounds**: Only used for toggles and status indicators.
- **Media Thumbnails**: 4px radius to match the UI, creating a cohesive grid in the Media Pool.

## Components
Consistent styling across the toolset:

- **Buttons**:
    - *Primary*: Solid Electric Blue with white text.
    - *Ghost/Tool*: No background, highlighting to `#2E2E2E` on hover. Used for timeline tools (blade, select, slip).
- **Inputs & Sliders**:
    - *Numerical Inputs*: Monospaced text, scrubbable (click and drag to change value).
    - *Sliders*: Thin 2px tracks with 12px circular handles in the Primary color.
- **Timeline Tracks**:
    - Dark gray strips with a 1px separation. Active tracks have an Electric Blue left-accent border.
- **Media Cards**:
    - Compact layouts with a hover-triggered "Play" preview and metadata overlay.
- **AI Badges**:
    - Small, Cyber Purple capsules with a subtle glow effect, used for "Auto-Caption," "Magic Mask," or "Face Refinement."
- **Checkboxes/Radios**:
    - Square with sharp 2px corners, emphasizing the precision-tool aesthetic.