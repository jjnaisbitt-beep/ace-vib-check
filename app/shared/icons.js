/* Ace Reliability icon set: app/shared/icons.js -> window.AceIcons. One file, no fonts, no network, original drawings.
 * Load it before the page's own scripts:  <script src="../shared/icons.js"></script>  ("shared/icons.js" in app/index.html).
 * Every call returns an SVG string. Color comes from the text color (currentColor), so set `color` on the parent.
 *
 *   AceIcons.svg(name, { size, label, cls })   size: px number (default 24) or text like '1.25em'. No label: aria-hidden.
 *                                              With a label: role="img" and that name. An unknown name draws 'machine', never a blank.
 *   AceIcons.machine(type, { size })           a machine by the app's own type key (m.type): motor cc_pump frame_pump vert_pump dd_fan
 *                                              belt_fan gear comp nh3, also conveyor mixer machine. Default size 40 (the finer drawing).
 *   AceIcons.level(n, { size, label })         the five level shapes, n = 1 GOOD .. 5 CALL ACE, 0 = not checked. Default size 16.
 *                                              Keep the word beside it: lv1 disc+check, lv2 check, lv3 triangle !, lv4 diamond+wrench,
 *                                              lv5 square+handset, lv0 dashed ring.
 *   AceIcons.tab(name, active)                 the five tabs (home route vibration sitemap cost), filled when active.
 *   AceIcons.has(name), AceIcons.names, AceIcons.aliases
 *
 * Names: tabs (above, +'-on'); machines (above; aliases pump vpump fan beltfan blower gearbox compressor agitator other);
 *   inputs sensor mic sensor-off mic-off; levels lv0..lv5; actions back next up down check close edit plus minus photo search
 *   settings phone send report trend-up trend-flat trend-down clock history pin download share stop play repeat note warning info
 *   grip more trash fit flag wrench bell.
 * Sizes: levels no smaller than 14 px, machines no smaller than 20 px. At 40 px and up, machines, sensor and mic switch to a finer
 * drawing. The shaded part of a machine is always the motor (the driver). CSS that helps: .ic{display:block;flex:none}
 * On white cards draw lv2 and lv3 in --ok-ink / --watch-ink or on a colored pill (their plain colors are under 3:1 on white).
 * From the design team's 01-icons piece (polish/01-icons), adapted: file name, level(), machine(), works under node for tests.
 */
(function (root) {
  'use strict';
  // 24 px grid, stroke 2, round ends
  const I = {
    home: '<path d="M4 10.5 12 4l8 6.5V20H4z"/><path d="M10 20v-6h4v6"/>',
    'home-on': '<mask id="@" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24"><path d="M0 0h24v24H0z" fill="#fff" stroke="none"/><g stroke="#000"><path d="M12 21v-6"/></g></mask><g mask="url(#@)"><path d="M4 10.5 12 4l8 6.5V20H4z" fill="currentColor"/></g>',
    route: '<path d="M6.5 19.5H17a3.5 3.5 0 0 0 0-7H9V3M9 3.2 16.5 6 9 8.8"/><circle cx="4.5" cy="19.5" r="2"/>',
    'route-on': '<path d="M6.5 19.5H17a3.5 3.5 0 0 0 0-7H9V3"/><path d="M9 3.2 16.5 6 9 8.8z" fill="currentColor"/><circle cx="4.5" cy="19.5" r="2" fill="currentColor"/>',
    vibration: '<path d="M2 12h2.5L7 5l3.5 14L14 7l2.5 8 1.5-3h4"/>',
    'vibration-on': '<mask id="@" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24"><path d="M0 0h24v24H0z" fill="#fff" stroke="none"/><g stroke="#000"><path d="M4 12h2.5l2-5 3 10 3-8 1.8 5 1.2-2H20"/></g></mask><g mask="url(#@)"><path d="M6 2h12a4 4 0 0 1 4 4v12a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V6a4 4 0 0 1 4-4Z" fill="currentColor" stroke="none"/></g>',
    sitemap: '<path d="M9 4 3 6.5V20l6-2.5 6 2.5 6-2.5V4l-6 2.5z"/><path d="M9 4v13.5M15 6.5V20"/>',
    'sitemap-on': '<mask id="@" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24"><path d="M0 0h24v24H0z" fill="#fff" stroke="none"/><g stroke="#000"><path d="M9 4v14M15 6v14" stroke-width="1.7"/></g></mask><g mask="url(#@)"><path d="M9 4 3 6.5V20l6-2.5 6 2.5 6-2.5V4l-6 2.5z" fill="currentColor"/></g>',
    cost: '<circle cx="12" cy="12" r="9.5"/><path d="M15 9.3c-.4-1.1-1.5-1.8-3-1.8-1.8 0-3 .8-3 2.2 0 3.2 6 1.4 6 4.6 0 1.4-1.2 2.2-3 2.2-1.5 0-2.6-.7-3-1.8M12 5.7v1.8M12 16.5v1.8"/>',
    'cost-on': '<mask id="@" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24"><path d="M0 0h24v24H0z" fill="#fff" stroke="none"/><g stroke="#000"><path d="M15 9.3c-.4-1.1-1.5-1.8-3-1.8-1.8 0-3 .8-3 2.2 0 3.2 6 1.4 6 4.6 0 1.4-1.2 2.2-3 2.2-1.5 0-2.6-.7-3-1.8M12 5.7v1.8M12 16.5v1.8"/></g></mask><g mask="url(#@)"><path d="M1.5 12a10.5 10.5 0 1 0 21 0a10.5 10.5 0 1 0 -21 0Z" fill="currentColor" stroke="none"/></g>',
    motor: '<path d="M6.5 6.5h10a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-10z" fill="currentColor" fill-opacity=".22"/><path d="M6.5 8H4.5a1.5 1.5 0 0 0-1.5 1.5v5A1.5 1.5 0 0 0 4.5 16h2M17.5 12H22M10 10.3h4M10 13.7h4M8 17.5v3M15.5 17.5v3M6 20.5h4M13.5 20.5h4"/><path d="M9.5 3h5v3.5h-5z" fill="currentColor"/>',
    cc_pump: '<path d="M10 11H3.5a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1H10" fill="currentColor" fill-opacity=".22"/><path d="M21.5 14.5A5.5 5.5 0 1 1 17.5 9.21V4M21.5 14.5V4M16.5 4H22.5"/><path d="M5 11V8.5h3V11M4 21h5M6.5 18v3"/><path d="M14.3 14.5a1.7 1.7 0 1 0 3.4 0a1.7 1.7 0 1 0 -3.4 0Z" fill="currentColor" stroke="none"/>',
    frame_pump: '<path d="M3 10.5h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1Z" fill="currentColor" fill-opacity=".22"/><path d="M21.5 13.5A4.5 4.5 0 1 1 18 9.11V4M21.5 13.5V4M17 4H22.5M8 13.5h4.5M10.25 11.5v4M2 20.5h20M5 16.5v4M17 18v2.5"/><path d="M15.6 13.5a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0Z" fill="currentColor" stroke="none"/>',
    vert_pump: '<path d="M7 10.5V6a3.5 3.5 0 0 1 3.5-3.5h2A3.5 3.5 0 0 1 16 6v4.5z" fill="currentColor" fill-opacity=".22"/><path d="M3.5 6H7v3H3.5z" fill="currentColor"/><path d="M8.5 10.5v6M14.5 10.5v6M14.5 13.5H20M21 10.5v6M3 16.5h15M9 16.5v5h5v-5"/>',
    dd_fan: '<path d="M5 8.5H3.5a1 1 0 0 0-1 1v3a1 1 0 0 0 1 1H5z" fill="currentColor" fill-opacity=".22"/><path d="M5 11h2"/><circle cx="14.5" cy="11" r="7.5"/><path d="M14.5 10.5C12.78 8.19 10.69 6.76 13.84 5.04C16.25 5.89 15.05 8.05 14.5 10.5ZM15 11C17.31 9.28 18.74 7.19 20.46 10.34C19.61 12.75 17.45 11.55 15 11ZM14.5 11.5C16.22 13.81 18.31 15.24 15.16 16.96C12.75 16.11 13.95 13.95 14.5 11.5ZM14 11C11.69 12.72 10.26 14.81 8.54 11.66C9.39 9.25 11.55 10.45 14 11Z" fill="currentColor" stroke="none"/><path d="M11 17.7 9.5 21.5h10L18 17.7"/>',
    belt_fan: '<path d="M13 4A6.5 6.5 0 0 0 6.56 9.6M13 4H22M13.68 16.96A6.5 6.5 0 0 0 19.31 8.93M19.3 9H22M22 3v7"/><path d="M2.4 19.5a2.1 2.1 0 1 0 4.2 0a2.1 2.1 0 1 0 -4.2 0Z" fill="currentColor" fill-opacity=".22"/><circle cx="13" cy="10.5" r="2.5"/><path d="M11.13 8.84L2.93 18.11M14.76 12.27L5.98 20.99"/>',
    gear: '<path d="M6 7.5H3.5a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1H6z" fill="currentColor" fill-opacity=".22"/><path d="M7 3.5h11a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-13a1 1 0 0 1 1-1ZM19 12.5h3M8 18.5v3M17 18.5v3M6 21.5h13"/><path d="M11.21 7.08L12.05 7.13A2.3 2.3 0 0 1 12.05 8.07L11.21 8.12A1.5 1.5 0 0 1 10.96 8.55L10.96 8.55L11.34 9.31A2.3 2.3 0 0 1 10.52 9.79L10.05 9.08A1.5 1.5 0 0 1 9.55 9.08L9.55 9.08L9.08 9.79A2.3 2.3 0 0 1 8.26 9.31L8.64 8.55A1.5 1.5 0 0 1 8.39 8.12L8.39 8.12L7.55 8.07A2.3 2.3 0 0 1 7.55 7.13L8.39 7.08A1.5 1.5 0 0 1 8.64 6.65L8.64 6.65L8.26 5.89A2.3 2.3 0 0 1 9.08 5.41L9.55 6.12A1.5 1.5 0 0 1 10.05 6.12L10.05 6.12L10.52 5.41A2.3 2.3 0 0 1 11.34 5.89L10.96 6.65A1.5 1.5 0 0 1 11.21 7.08ZM16.68 12.3L17.9 12.59A4.1 4.1 0 0 1 17.74 13.74L16.49 13.68A2.9 2.9 0 0 1 16.05 14.43L16.05 14.43L16.7 15.49A4.1 4.1 0 0 1 15.78 16.19L14.94 15.27A2.9 2.9 0 0 1 14.1 15.48L14.1 15.48L13.81 16.7A4.1 4.1 0 0 1 12.66 16.54L12.72 15.29A2.9 2.9 0 0 1 11.97 14.85L11.97 14.85L10.91 15.5A4.1 4.1 0 0 1 10.21 14.58L11.13 13.74A2.9 2.9 0 0 1 10.92 12.9L10.92 12.9L9.7 12.61A4.1 4.1 0 0 1 9.86 11.46L11.11 11.52A2.9 2.9 0 0 1 11.55 10.77L11.55 10.77L10.9 9.71A4.1 4.1 0 0 1 11.82 9.01L12.66 9.93A2.9 2.9 0 0 1 13.5 9.72L13.5 9.72L13.79 8.5A4.1 4.1 0 0 1 14.94 8.66L14.88 9.91A2.9 2.9 0 0 1 15.63 10.35L15.63 10.35L16.69 9.7A4.1 4.1 0 0 1 17.39 10.62L16.47 11.46A2.9 2.9 0 0 1 16.68 12.3ZM12.7 12.6a1.1 1.1 0 1 0 2.2 0a1.1 1.1 0 1 0 -2.2 0Z" fill="currentColor" stroke="none" fill-rule="evenodd"/>',
    comp: '<path d="M5.25 14h13.5a3 3 0 0 1 0 6H5.25a3 3 0 0 1 0-6ZM6 20v2M18 20v2M13 10h8M13 6.5h8M14.5 14V3.5h5V14M9 10.5h5.5"/><path d="M3 7.5h6V14H3z" fill="currentColor" fill-opacity=".22"/>',
    conveyor: '<path d="M5 11.5h14a3 3 0 0 1 0 6H5a3 3 0 0 1 0-6ZM6 17.5v4M18 17.5v4M8 11.5V5h7v6.5M11.5 5v2.5"/><path d="M4.1 14.5a1.1 1.1 0 1 0 2.2 0a1.1 1.1 0 1 0 -2.2 0ZM17.7 14.5a1.1 1.1 0 1 0 2.2 0a1.1 1.1 0 1 0 -2.2 0ZM10.9 14.5a1.1 1.1 0 1 0 2.2 0a1.1 1.1 0 1 0 -2.2 0Z" fill="currentColor" stroke="none"/>',
    mixer: '<path d="M9 2.5h6v5H9z" fill="currentColor" fill-opacity=".22"/><path d="M4 11v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8M3 10.5h18M12 7.5V17M8 15.5l8 3M16 15.5l-8 3"/>',
    machine: '<path d="M4 7h16v11H4zM7 18v3M17 18v3M8 7V4h5v3"/><circle cx="12" cy="12.5" r="2.5"/>',
    sensor: '<path d="M8.5 8.5h7V15h-7z" fill="currentColor" fill-opacity=".22"/><path d="M6.5 15h11v3h-11z" fill="currentColor"/><path d="M12 8.5V6.5c0-2.5 1.5-4 4-4h5M3 21.5h18"/>',
    'sensor-off': '<mask id="@" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24"><path d="M0 0h24v24H0z" fill="#fff" stroke="none"/><g stroke="#000"><path d="M3.5 3.5l17 17" stroke-width="5"/></g></mask><g mask="url(#@)"><path d="M8.5 8.5h7V15h-7zM12 8.5V6.5c0-2.5 1.5-4 4-4h5M3 21.5h12"/><path d="M6.5 15h8v3h-8z" fill="currentColor"/></g><path d="M3.5 3.5l17 17"/>',
    mic: '<path d="M11 21.5H5a2 2 0 0 1-2-2v-15a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2V7M8 5.5h2"/><path d="M17.5 10a2 2 0 0 1 2 2v3a2 2 0 0 1-4 0v-3a2 2 0 0 1 2-2ZM13 15.5a4.5 4.5 0 0 0 9 0M17.5 20v2"/>',
    'mic-off': '<mask id="@" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24"><path d="M0 0h24v24H0z" fill="#fff" stroke="none"/><g stroke="#000"><path d="M3.5 3.5l17 17" stroke-width="5"/></g></mask><g mask="url(#@)"><path d="M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3ZM5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7"/></g><path d="M3.5 3.5l17 17"/>',
    lv0: '<path d="M21.26 14.14A9.5 9.5 0 0 1 18.48 18.95M14.78 21.08A9.5 9.5 0 0 1 9.22 21.08M5.52 18.95A9.5 9.5 0 0 1 2.74 14.14M2.74 9.86A9.5 9.5 0 0 1 5.52 5.05M9.22 2.92A9.5 9.5 0 0 1 14.78 2.92M18.48 5.05A9.5 9.5 0 0 1 21.26 9.86" stroke-width="2.4"/>',
    lv1: '<path d="M1 12a11 11 0 1 0 22 0a11 11 0 1 0 -22 0ZM8.29 11.31L10.64 13.66L15.85 7.77A1.4 1.4 0 0 1 17.95 9.63L11.75 16.63A1.4 1.4 0 0 1 9.71 16.69L6.31 13.29A1.4 1.4 0 0 1 8.29 11.31Z" fill="currentColor" stroke="none" fill-rule="evenodd"/>',
    lv2: '<path d="M3.5 12.8 9.3 18.5 20.5 6" stroke-width="4.6"/>',
    lv3: '<path d="M10.46 2.61Q12 -.2 13.54 2.61L22.86 19.59Q24.4 22.4 21.2 22.4L2.8 22.4Q-.4 22.4 1.14 19.59ZM13.4 8.3L13.4 13.6A1.4 1.4 0 0 1 10.6 13.6L10.6 8.3A1.4 1.4 0 0 1 13.4 8.3ZM10.4 18.1a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0 -3.2 0Z" fill="currentColor" stroke="none" fill-rule="evenodd"/>',
    lv4: '<path d="M9.6 1.4Q12 -1 14.4 1.4L22.6 9.6Q25 12 22.6 14.4L14.4 22.6Q12 25 9.6 22.6L1.4 14.4Q-1 12 1.4 9.6ZM17.2 9a3.9 3.9 0 0 1-5 4.7l-3 3a1.75 1.75 0 0 1-2.4-2.4l3-3a3.9 3.9 0 0 1 4.7-5l-2.1 2.1.5 2.2 2.2.5z" fill="currentColor" stroke="none" fill-rule="evenodd"/>',
    lv5: '<path d="M1 2.8Q1 1 2.8 1L21.2 1Q23 1 23 2.8L23 21.2Q23 23 21.2 23L2.8 23Q1 23 1 21.2ZM4.56 5.76C6 3.72 7.92 3.6 8.88 5.28L10.44 8.16C11.04 9.36 10.56 10.2 9.36 11.16C10.2 12.84 11.16 13.8 12.84 14.64C13.8 13.44 14.64 12.96 15.84 13.56L18.72 15.12C20.4 16.08 20.28 18 18.24 19.44C14.88 21.72 2.28 9.12 4.56 5.76Z" fill="currentColor" stroke="none" fill-rule="evenodd"/>',
    back: '<path d="M15 5l-7 7 7 7"/>',
    next: '<path d="M9 5l7 7-7 7"/>',
    check: '<path d="M4.5 12.5l5 5 10-11"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    edit: '<path d="M4 20l1-4.5L16 4.5a1.4 1.4 0 0 1 2 0L19.5 6a1.4 1.4 0 0 1 0 2L8.5 19zM13.5 7l3.5 3.5"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    minus: '<path d="M5 12h14"/>',
    photo: '<path d="M4.5 7.5H8L9.5 5h5L16 7.5h3.5A1.5 1.5 0 0 1 21 9v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18V9a1.5 1.5 0 0 1 1.5-1.5Z"/><circle cx="12" cy="13" r="3.25"/>',
    search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 20.5 20.5"/>',
    settings: '<path d="M18.97 12.63L21.57 14.11A9.8 9.8 0 0 1 20.26 17.27L17.38 16.48A7 7 0 0 1 16.48 17.38L16.48 17.38L17.27 20.26A9.8 9.8 0 0 1 14.11 21.57L12.63 18.97A7 7 0 0 1 11.37 18.97L11.37 18.97L9.89 21.57A9.8 9.8 0 0 1 6.73 20.26L7.52 17.38A7 7 0 0 1 6.62 16.48L6.62 16.48L3.74 17.27A9.8 9.8 0 0 1 2.43 14.11L5.03 12.63A7 7 0 0 1 5.03 11.37L5.03 11.37L2.43 9.89A9.8 9.8 0 0 1 3.74 6.73L6.62 7.52A7 7 0 0 1 7.52 6.62L7.52 6.62L6.73 3.74A9.8 9.8 0 0 1 9.89 2.43L11.37 5.03A7 7 0 0 1 12.63 5.03L12.63 5.03L14.11 2.43A9.8 9.8 0 0 1 17.27 3.74L16.48 6.62A7 7 0 0 1 17.38 7.52L17.38 7.52L20.26 6.73A9.8 9.8 0 0 1 21.57 9.89L18.97 11.37A7 7 0 0 1 18.97 12.63Z"/><circle cx="12" cy="12" r="2.75"/>',
    phone: '<path d="M4.31 5.55C5.8 3.44 7.78 3.32 8.78 5.06L10.39 8.03C11.01 9.27 10.51 10.14 9.27 11.13C10.14 12.87 11.13 13.86 12.87 14.73C13.86 13.49 14.73 12.99 15.97 13.61L18.94 15.22C20.68 16.22 20.56 18.2 18.45 19.69C14.98 22.04 1.96 9.02 4.31 5.55Z"/>',
    send: '<path d="M21 3 3 10l7 4 4 7zM10 14l5-5"/>',
    report: '<path d="M6 3h8l5 5v11.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 19.5v-15A1.5 1.5 0 0 1 6.5 3M14 3v5h5M8.5 16.5l2.5-3 2 2 2.5-3"/>',
    'trend-up': '<path d="M3 17l6-6 4 4 8-8M15.5 7H21v5.5"/>',
    'trend-flat': '<path d="M3 12h17M16 7.5l4.5 4.5-4.5 4.5"/>',
    'trend-down': '<path d="M3 7l6 6 4-4 8 8M15.5 17H21v-5.5"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5.5l3.5 2"/>',
    pin: '<path d="M12 21.5c-4-4-7-7.5-7-11.5a7 7 0 0 1 14 0c0 4-3 7.5-7 11.5Z"/><circle cx="12" cy="10" r="2.5"/>',
    download: '<path d="M12 3.5V15M7 10.5l5 5 5-5M4 20h16"/>',
    stop: '<path d="M6.5 6.5h11v11h-11z" fill="currentColor"/>',
    play: '<path d="M8 5l11 7-11 7z" fill="currentColor"/>',
    repeat: '<path d="M19.5 9A8 8 0 1 0 20 13.5M20 4v5h-5"/>',
    note: '<path d="M5.5 4h13A1.5 1.5 0 0 1 20 5.5V14l-6 6H5.5A1.5 1.5 0 0 1 4 18.5v-13A1.5 1.5 0 0 1 5.5 4ZM20 14h-6v6M8 9h8M8 13h3"/>',
    warning: '<path d="M10.72 4.26Q12 2 13.28 4.26L21.22 18.24Q22.5 20.5 19.9 20.5L4.1 20.5Q1.5 20.5 2.78 18.24ZM12 9.5v4"/><path d="M10.75 17a1.25 1.25 0 1 0 2.5 0a1.25 1.25 0 1 0 -2.5 0Z" fill="currentColor" stroke="none"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11.5v5"/><path d="M10.75 8a1.25 1.25 0 1 0 2.5 0a1.25 1.25 0 1 0 -2.5 0Z" fill="currentColor" stroke="none"/>',
    grip: '<path d="M5 8.5h14M5 15.5h14"/>',
    more: '<path d="M3.1 12a1.9 1.9 0 1 0 3.8 0a1.9 1.9 0 1 0 -3.8 0ZM10.1 12a1.9 1.9 0 1 0 3.8 0a1.9 1.9 0 1 0 -3.8 0ZM17.1 12a1.9 1.9 0 1 0 3.8 0a1.9 1.9 0 1 0 -3.8 0Z" fill="currentColor" stroke="none"/>',
    history: '<path d="M4 9a8.5 8.5 0 1 1-.5 4M4 4v5h5M12 7.5V12l3 2"/>',
    share: '<path d="M12 15V3.5M7.5 7.5 12 3l4.5 4.5M5 12v7.5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V12"/>',
    trash: '<path d="M4 6.5h16M9 6.5V4h6v2.5M6 6.5l1 14h10l1-14M10 10.5v6M14 10.5v6"/>',
    fit: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>',
    flag: '<path d="M6 21.5V3l13 4.5L6 12"/>',
    wrench: '<path d="M20.5 7.5a5 5 0 0 1-6.7 5.6L7 20a2.1 2.1 0 0 1-3-3l6.9-6.8A5 5 0 0 1 16.5 3.5l-3 3 .8 3.2 3.2.8z"/>',
    up: '<path d="M12 20V4.5M5.5 11 12 4.5 18.5 11"/>',
    down: '<path d="M12 4v15.5M5.5 13l6.5 6.5 6.5-6.5"/>',
    bell: '<path d="M5 17c1.5-1.5 2-3 2-6.5a5 5 0 0 1 10 0c0 3.5.5 5 2 6.5zM10.5 20.5h3M12 3v2.5"/>'
  };
  // 48 px grid, for 40 px and larger
  const B = {
    motor: '<path d="M13 13h21v21H13z" fill="currentColor" fill-opacity=".22"/><path d="M13 14.5H8a3 3 0 0 0-3 3v12a3 3 0 0 0 3 3h5M8.5 19v9M34 14.5h1.5a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H34M38.5 21.5H45v4h-6.5M17.5 17h12M17.5 21.3h12M17.5 25.7h12M17.5 30h12M18 13V6.5A1 1 0 0 1 19 5.5h9a1 1 0 0 1 1 1V13M18 9h11M15 34l-2.5 6.5H22L21 34M27 34l-1 6.5h9.5L33 34"/>',
    cc_pump: '<path d="M6 20h15a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-15a3 3 0 0 1-3-3v-9a3 3 0 0 1 3-3Z" fill="currentColor" fill-opacity=".22"/><path d="M9 24.2h9M9 27.5h9M9 30.8h9M9 20v-5.5h8V20M10 35l-1.5 6.5h8L15 35M22 22.5h2M22 32.5h2"/><path d="M44 27.5A10.5 10.5 0 1 1 36 17.3V8M44 27.5V8M34 8H46"/><path d="M28 41.5h11M31 37.7v3.8M36 37.7v3.8"/><circle cx="33.5" cy="27.5" r="4.5"/><path d="M31.9 27.5a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0 -3.2 0Z" fill="currentColor" stroke="none"/>',
    frame_pump: '<path d="M6 20h9.5a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-9.5a3 3 0 0 1-3-3v-7a3 3 0 0 1 3-3Z" fill="currentColor" fill-opacity=".22"/><path d="M7.5 24.3h5M7.5 28.7h5M7 20v-4.5h6.5V20M16.5 26.5h2.7M23 26.5h3M19.2 22v9M23 22v9M2.5 41.5h43M6.5 33v8.5M13.5 33v8.5M31 35v6.5M38 35v6.5"/><path d="M43 26.5A8.5 8.5 0 1 1 36.5 18.24V8M43 26.5V8M34.7 8H44.8"/><circle cx="34.5" cy="26.5" r="3.5"/><path d="M33.3 26.5a1.2 1.2 0 1 0 2.4 0a1.2 1.2 0 1 0 -2.4 0Z" fill="currentColor" stroke="none"/>',
    vert_pump: '<path d="M14 21V9a5 5 0 0 1 5-5h8a5 5 0 0 1 5 5v12z" fill="currentColor" fill-opacity=".22"/><path d="M18.5 10.5v6M23 10.5v6M27.5 10.5v6M11.5 21h23M15 21v12M31 21v3h9M31 33v-2.5h9M42 20.5v13.5M19.5 33v-7h7v7M6 33h30M18.5 33v11.5h9V33M4 40c1.8-2 3.7-2 5.5 0s3.7 2 5.5 0M31 40c1.8-2 3.7-2 5.5 0s3.7 2 5.5 0"/>',
    dd_fan: '<path d="M5.5 16h7a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1h-7a3 3 0 0 1-3-3v-8a3 3 0 0 1 3-3Z" fill="currentColor" fill-opacity=".22"/><path d="M13.5 23h2M6.5 20.5h3.5M6.5 25.5h3.5"/><circle cx="30.5" cy="23" r="15"/><path d="M30.5 21.5C27.59 16.89 23.97 13.31 29.41 10.75C33.42 12.32 31.41 16.92 30.5 21.5ZM31.93 22.54C35.41 18.34 37.69 13.79 41.81 18.17C41.56 22.48 36.57 21.98 31.93 22.54ZM31.38 24.21C36.45 26.23 41.48 27 38.59 32.27C34.41 33.36 33.34 28.46 31.38 24.21ZM29.62 24.21C29.27 29.65 30.09 34.68 24.18 33.55C21.86 29.92 26.19 27.39 29.62 24.21ZM29.07 22.54C23.79 23.88 19.27 26.22 18.51 20.25C21.25 16.92 25 20.26 29.07 22.54Z" fill="currentColor" stroke="none"/><path d="M27.5 23a3 3 0 1 0 6 0a3 3 0 1 0 -6 0Z" fill="currentColor" stroke="none"/><path d="M21.5 35l-4 7.5M39.5 35l4 7.5M13.5 42.5h32"/>',
    belt_fan: '<path d="M28 7.5A14.5 14.5 0 0 0 13.54 20.99M28 7.5H45M25.98 36.36A14.5 14.5 0 0 0 42.18 18.99M42.2 19H45M45 5.5v15.5"/><circle cx="28" cy="22" r="7.5"/><path d="M25.8 22a2.2 2.2 0 1 0 4.4 0a2.2 2.2 0 1 0 -4.4 0Z" fill="currentColor" stroke="none"/><path d="M22.67 16.72L5.02 34.54M31.78 28.48L10.12 41.13"/><path d="M3.8 37.5a4.2 4.2 0 1 0 8.4 0a4.2 4.2 0 1 0 -8.4 0Z" fill="currentColor" fill-opacity=".22"/><path d="M6.7 37.5a1.3 1.3 0 1 0 2.6 0a1.3 1.3 0 1 0 -2.6 0Z" fill="currentColor" stroke="none"/><path d="M3 44.5h11M20 44.5h20M24.5 36.5l-1.5 8M35 35l1.5 9.5"/>',
    gear: '<path d="M6 15h8a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1h-8a3 3 0 0 1-3-3v-8a3 3 0 0 1 3-3Z" fill="currentColor" fill-opacity=".22"/><path d="M7 19.7h4.5M7 24.3h4.5M6.5 15v-4h5.5v4M17 7h23.5a1.5 1.5 0 0 1 1.5 1.5v28a1.5 1.5 0 0 1-1.5 1.5H17a1.5 1.5 0 0 1-1.5-1.5v-28A1.5 1.5 0 0 1 17 7ZM42 25.5h4M20 38l-1.5 5h7M37.5 38l1.5 5h-7"/><path d="M25.77 14.43L27.3 14.72A4.9 4.9 0 0 1 27.15 16.09L25.6 16.06A3.4 3.4 0 0 1 25.11 16.95L25.11 16.95L25.99 18.24A4.9 4.9 0 0 1 24.92 19.1L23.84 17.98A3.4 3.4 0 0 1 22.87 18.27L22.87 18.27L22.58 19.8A4.9 4.9 0 0 1 21.21 19.65L21.24 18.1A3.4 3.4 0 0 1 20.35 17.61L20.35 17.61L19.06 18.49A4.9 4.9 0 0 1 18.2 17.42L19.32 16.34A3.4 3.4 0 0 1 19.03 15.37L19.03 15.37L17.5 15.08A4.9 4.9 0 0 1 17.65 13.71L19.2 13.74A3.4 3.4 0 0 1 19.69 12.85L19.69 12.85L18.81 11.56A4.9 4.9 0 0 1 19.88 10.7L20.96 11.82A3.4 3.4 0 0 1 21.93 11.53L21.93 11.53L22.22 10A4.9 4.9 0 0 1 23.59 10.15L23.56 11.7A3.4 3.4 0 0 1 24.45 12.19L24.45 12.19L25.74 11.31A4.9 4.9 0 0 1 26.6 12.38L25.48 13.46A3.4 3.4 0 0 1 25.77 14.43ZM21.2 14.9a1.2 1.2 0 1 0 2.4 0a1.2 1.2 0 1 0 -2.4 0ZM38.17 24.58L40.2 24.94A9.2 9.2 0 0 1 40.12 26.42L38.07 26.57A7.2 7.2 0 0 1 37.73 27.75L37.73 27.75L39.4 28.95A9.2 9.2 0 0 1 38.69 30.26L36.77 29.5A7.2 7.2 0 0 1 35.96 30.42L35.96 30.42L36.94 32.23A9.2 9.2 0 0 1 35.73 33.09L34.34 31.58A7.2 7.2 0 0 1 33.2 32.05L33.2 32.05L33.3 34.11A9.2 9.2 0 0 1 31.84 34.36L31.24 32.4A7.2 7.2 0 0 1 30.01 32.33L30.01 32.33L29.21 34.22A9.2 9.2 0 0 1 27.78 33.82L28.09 31.79A7.2 7.2 0 0 1 27.02 31.2L27.02 31.2L25.47 32.55A9.2 9.2 0 0 1 24.36 31.57L25.52 29.87A7.2 7.2 0 0 1 24.81 28.87L24.81 28.87L22.83 29.43A9.2 9.2 0 0 1 22.25 28.06L24.04 27.03A7.2 7.2 0 0 1 23.83 25.82L23.83 25.82L21.8 25.46A9.2 9.2 0 0 1 21.88 23.98L23.93 23.83A7.2 7.2 0 0 1 24.27 22.65L24.27 22.65L22.6 21.45A9.2 9.2 0 0 1 23.31 20.14L25.23 20.9A7.2 7.2 0 0 1 26.04 19.98L26.04 19.98L25.06 18.17A9.2 9.2 0 0 1 26.27 17.31L27.66 18.82A7.2 7.2 0 0 1 28.8 18.35L28.8 18.35L28.7 16.29A9.2 9.2 0 0 1 30.16 16.04L30.76 18A7.2 7.2 0 0 1 31.99 18.07L31.99 18.07L32.79 16.18A9.2 9.2 0 0 1 34.22 16.58L33.91 18.61A7.2 7.2 0 0 1 34.98 19.2L34.98 19.2L36.53 17.85A9.2 9.2 0 0 1 37.64 18.83L36.48 20.53A7.2 7.2 0 0 1 37.19 21.53L37.19 21.53L39.17 20.97A9.2 9.2 0 0 1 39.75 22.34L37.96 23.37A7.2 7.2 0 0 1 38.17 24.58ZM28.6 25.2a2.4 2.4 0 1 0 4.8 0a2.4 2.4 0 1 0 -4.8 0Z" fill="currentColor" stroke="none" fill-rule="evenodd"/>',
    comp: '<path d="M10 27h28a6.75 6.75 0 0 1 0 13.5H10A6.75 6.75 0 0 1 10 27ZM11 40.5V44M37 40.5V44M8.5 44h5M34.5 44h5M28 27V10.5h9V27M25.5 14h14M25.5 18h14M25.5 22h14M27 10.5h11M30 10.5V6h5v4.5M17.5 20.5H28"/><path d="M6 14.5h11.5V27H6z" fill="currentColor" fill-opacity=".22"/><path d="M9.5 18.7h4.5M9.5 22.7h4.5M22 15v11"/><circle cx="24" cy="33.7" r="2.5"/>',
    conveyor: '<path d="M9 23h30a5.5 5.5 0 0 1 0 11H9a5.5 5.5 0 0 1 0-11ZM11 34v9.5M37 34v9.5M8 43.5h6M34 43.5h6M10 23V13h11v10M15.5 13v4M26 23V9h13v14M32.5 9v5"/><circle cx="9" cy="28.5" r="1.8"/><circle cx="39" cy="28.5" r="1.8"/><path d="M17.4 28.5a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0 -3.2 0ZM27.4 28.5a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0 -3.2 0Z" fill="currentColor" stroke="none"/><path d="M20 36h8v6h-8z" fill="currentColor" fill-opacity=".22"/>',
    mixer: '<path d="M18 4h12v10H18z" fill="currentColor" fill-opacity=".22"/><path d="M22 7.5v3M26 7.5v3M5 19h38M8 19v19a5 5 0 0 0 5 5h22a5 5 0 0 0 5-5V19M20 14v5h8v-5M24 19v15M24 34c-3-4-8-4-8 0s5 4 8 0 8-4 8 0-5 4-8 0"/>',
    sensor: '<path d="M15 14h16v11H15z" fill="currentColor" fill-opacity=".22"/><path d="M12.5 31H20v7h-7.5zM26 31h7.5v7H26z" fill="currentColor"/><path d="M13 25h20l1.5 2.5V31h-23v-3.5zM19.5 25v6M26.5 25v6M19.5 14V10h7v4M15 18h16M23 10V8.5c0-3 2-5 5-5h9.5a4 4 0 0 1 0 8H38a4 4 0 0 0 0 8h7M4 42.5h38"/>',
    mic: '<path d="M21 43H10.5a4 4 0 0 1-4-4V9a4 4 0 0 1 4-4h17a4 4 0 0 1 4 4v6.5M16 10h6"/><path d="M34 20a4.5 4.5 0 0 1 4.5 4.5v6a4.5 4.5 0 0 1-9 0v-6A4.5 4.5 0 0 1 34 20Z" fill="currentColor" fill-opacity=".22"/><path d="M25 30.5a9 9 0 0 0 18 0M34 39.5V44M29.5 44h9M12 20v6M16.5 17.5v11M21 20.5v5"/>'
  };
  // other names for the same picture, including the app's machine type keys
  const A = {pump:'frame_pump',vpump:'vert_pump',fan:'dd_fan',beltfan:'belt_fan',blower:'belt_fan',gearbox:'gear',compressor:'comp',nh3:'comp',agitator:'mixer',other:'machine',map:'sitemap',vib:'vibration',camera:'photo',menu:'more',reorder:'grip',redo:'repeat',mail:'send','sensor-missing':'sensor-off','mic-blocked':'mic-off',good:'lv1',okay:'lv2',watch:'lv3',fix:'lv4',call:'lv5'};
  let n = 0;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const real = k => own(I, k) ? k : own(A, k) ? A[k] : '';
  function svg(name, o) {
    o = o || {};
    const k = real(String(name)) || 'machine', size = o.size || 24, big = own(B, k) && parseFloat(size) >= 40, id = 'ic-m' + (++n);
    const body = (big ? B : I)[k].replace(/@/g, id);
    return '<svg class="ic ic-' + k + (o.cls ? ' ' + esc(o.cls) : '') + '" width="' + esc(size) + '" height="' + esc(size) + '" viewBox="0 0 ' + (big ? '48 48' : '24 24') +
      '" fill="none" stroke="currentColor" stroke-width="' + (big ? 2.2 : 2) + '" stroke-linecap="round" stroke-linejoin="round" focusable="false" ' +
      (o.label ? 'role="img" aria-label="' + esc(o.label) + '"' : 'aria-hidden="true"') + '>' + body + '</svg>';
  }
  const api = {
    svg: svg,
    tab: (name, on, o) => svg(on && own(I, real(name) + '-on') ? real(name) + '-on' : name, o),
    machine: (type, o) => svg(type || 'motor', Object.assign({ size: 40 }, o || {})),
    level: (lv, o) => { const v = Math.round(Number(lv)); return svg('lv' + (v >= 1 && v <= 5 ? v : 0), Object.assign({ size: 16 }, o || {})); },
    has: name => !!real(String(name)),
    names: Object.keys(I), aliases: Object.assign({}, A)
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.AceIcons = api;
})(typeof self !== 'undefined' ? self : typeof globalThis !== 'undefined' ? globalThis : this);
