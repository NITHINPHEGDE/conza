import React from 'react';
import { View, StyleSheet, useWindowDimensions } from 'react-native';
import Svg, { Path, Rect, Line, Polygon } from 'react-native-svg';

// ── Brand Logo: Crane + Buildings (matches reference illustration) ──────────
export const ConzaBrandMark = ({ width = 56, height = 52 }) => (
  <Svg width={width} height={height} viewBox="0 0 64 58" fill="none">
    {/* Ground baseline */}
    <Line x1="4" y1="54" x2="60" y2="54" stroke="#1A1814" strokeWidth="2.2" strokeLinecap="round" />

    {/* Tall building (behind-right) */}
    <Polygon points="28,54 28,28 40,21 40,54" fill="#FFFFFF" stroke="#1A1814" strokeWidth="1.8" strokeLinejoin="round" />
    <Polygon points="34,54 34,25 40,21 40,54" fill="#F6B91E" stroke="#1A1814" strokeWidth="1.8" strokeLinejoin="round" />
    <Line x1="31" y1="33" x2="31" y2="49" stroke="#1A1814" strokeWidth="1.3" />

    {/* Medium building (front-right) */}
    <Polygon points="40,54 40,34 50,30 50,54" fill="#F6B91E" stroke="#1A1814" strokeWidth="1.8" strokeLinejoin="round" />
    <Rect x="50" y="39" width="6" height="15" fill="#FFFFFF" stroke="#1A1814" strokeWidth="1.8" strokeLinejoin="round" />
    <Line x1="53" y1="43" x2="53" y2="50" stroke="#1A1814" strokeWidth="1.2" />

    {/* Crane mast (left) */}
    <Rect x="11" y="16" width="6" height="38" fill="#FFFFFF" stroke="#1A1814" strokeWidth="1.8" />
    <Line x1="11" y1="22" x2="17" y2="29" stroke="#1A1814" strokeWidth="1.3" />
    <Line x1="17" y1="22" x2="11" y2="29" stroke="#1A1814" strokeWidth="1.3" />
    <Line x1="11" y1="30" x2="17" y2="37" stroke="#1A1814" strokeWidth="1.3" />
    <Line x1="17" y1="30" x2="11" y2="37" stroke="#1A1814" strokeWidth="1.3" />
    <Line x1="11" y1="38" x2="17" y2="45" stroke="#1A1814" strokeWidth="1.3" />
    <Line x1="17" y1="38" x2="11" y2="45" stroke="#1A1814" strokeWidth="1.3" />
    <Line x1="11" y1="46" x2="17" y2="53" stroke="#1A1814" strokeWidth="1.3" />
    <Line x1="17" y1="46" x2="11" y2="53" stroke="#1A1814" strokeWidth="1.3" />

    {/* Crane cab & counterweight */}
    <Rect x="4" y="11" width="9" height="6" rx="1" fill="#F6B91E" stroke="#1A1814" strokeWidth="1.7" />
    <Rect x="11" y="11" width="8" height="5" fill="#F6B91E" stroke="#1A1814" strokeWidth="1.7" />

    {/* Crane top peak & boom */}
    <Polygon points="14,3 10,11 18,11" fill="#FFFFFF" stroke="#1A1814" strokeWidth="1.7" strokeLinejoin="round" />
    <Line x1="4" y1="11" x2="58" y2="11" stroke="#1A1814" strokeWidth="2.2" strokeLinecap="round" />
    <Line x1="14" y1="3" x2="56" y2="11" stroke="#1A1814" strokeWidth="1.4" />
    <Line x1="14" y1="3" x2="6" y2="11" stroke="#1A1814" strokeWidth="1.4" />

    {/* Hanging cable & hook */}
    <Line x1="50" y1="11" x2="50" y2="21" stroke="#1A1814" strokeWidth="1.6" />
    <Rect x="48" y="20" width="4" height="3" fill="#F6B91E" stroke="#1A1814" strokeWidth="1.3" />
    <Path d="M50 23 C50 26, 53 26.5, 53 24.5 C53 23.5, 51.8 23.2, 51.5 24" stroke="#1A1814" strokeWidth="1.6" strokeLinecap="round" fill="none" />
  </Svg>
);

// ── Hand-drawn golden brush swoosh underline ────────────────────────────────
export const HeroSwooshUnderline = ({ width = 235 }) => (
  <Svg width={width} height={14} viewBox="0 0 240 14" fill="none" style={{ marginTop: 1 }}>
    <Path
      d="M3 10.5 C68 4.5, 165 2.5, 236 4.5"
      stroke="#F5B21B"
      strokeWidth="3.2"
      strokeLinecap="round"
    />
    <Path
      d="M52 12.2 C110 8.2, 175 7.2, 224 8.2"
      stroke="#F5B21B"
      strokeWidth="1.9"
      strokeLinecap="round"
      opacity={0.9}
    />
  </Svg>
);

// ── Minimalist Architectural Blueprint & Contour Watermark ──────────────────
export const SignupBackgroundArtwork = () => {
  const { width, height } = useWindowDimensions();
  const blueprintStroke = 'rgba(214, 172, 72, 0.30)';
  const contourStroke   = 'rgba(222, 194, 128, 0.26)';

  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { zIndex: 0 }]}>
      <Svg
        width={width}
        height={height}
        viewBox="0 0 390 844"
        preserveAspectRatio="xMidYMid slice"
        fill="none"
      >
        {/* ── Top-right organic topographical contour lines ── */}
        <Path d="M180 -8 C196 42, 230 68, 272 92 C318 118, 360 144, 405 186" stroke={contourStroke} strokeWidth="0.9" />
        <Path d="M200 -8 C214 36, 246 60, 286 82 C328 106, 368 130, 408 168" stroke={contourStroke} strokeWidth="0.9" />
        <Path d="M220 -8 C232 30, 262 52, 300 72 C338 94, 375 116, 410 150" stroke={contourStroke} strokeWidth="0.9" />
        <Path d="M240 -8 C250 24, 278 44, 314 62 C348 82, 382 102, 412 132" stroke={contourStroke} strokeWidth="0.9" />
        <Path d="M260 -8 C268 18, 294 36, 328 52 C358 70, 388 88, 414 114" stroke={contourStroke} strokeWidth="0.9" />
        <Path d="M280 -8 C286 12, 310 28, 342 42 C368 58, 394 74, 416 96" stroke={contourStroke} strokeWidth="0.9" />

        {/* ── Tower crane silhouette (upper right, jib angled up-left) ── */}
        {/* Lattice mast */}
        <Line x1="333" y1="88" x2="333" y2="196" stroke={blueprintStroke} strokeWidth="0.85" />
        <Line x1="342" y1="88" x2="342" y2="196" stroke={blueprintStroke} strokeWidth="0.85" />
        <Line x1="333" y1="98"  x2="342" y2="108" stroke={blueprintStroke} strokeWidth="0.7" />
        <Line x1="342" y1="98"  x2="333" y2="108" stroke={blueprintStroke} strokeWidth="0.7" />
        <Line x1="333" y1="110" x2="342" y2="120" stroke={blueprintStroke} strokeWidth="0.7" />
        <Line x1="342" y1="110" x2="333" y2="120" stroke={blueprintStroke} strokeWidth="0.7" />
        <Line x1="333" y1="122" x2="342" y2="132" stroke={blueprintStroke} strokeWidth="0.7" />
        <Line x1="342" y1="122" x2="333" y2="132" stroke={blueprintStroke} strokeWidth="0.7" />
        <Line x1="333" y1="134" x2="342" y2="144" stroke={blueprintStroke} strokeWidth="0.7" />
        <Line x1="342" y1="134" x2="333" y2="144" stroke={blueprintStroke} strokeWidth="0.7" />
        <Line x1="333" y1="146" x2="342" y2="156" stroke={blueprintStroke} strokeWidth="0.7" />
        <Line x1="342" y1="146" x2="333" y2="156" stroke={blueprintStroke} strokeWidth="0.7" />
        {/* Top peak, operator cab, angled jib (up-left) & counter-jib (down-right) */}
        <Polygon points="337.5,72 332,88 343,88" stroke={blueprintStroke} strokeWidth="0.85" />
        <Line x1="256" y1="96" x2="394" y2="124" stroke={blueprintStroke} strokeWidth="0.95" />
        <Line x1="256" y1="101" x2="394" y2="129" stroke={blueprintStroke} strokeWidth="0.7" />
        <Line x1="337.5" y1="72" x2="262" y2="97" stroke={blueprintStroke} strokeWidth="0.75" />
        <Line x1="337.5" y1="72" x2="388" y2="123" stroke={blueprintStroke} strokeWidth="0.75" />
        {/* Cable & hook */}
        <Line x1="274" y1="100" x2="274" y2="142" stroke={blueprintStroke} strokeWidth="0.75" />
        <Rect x="272" y="140" width="4" height="3" stroke={blueprintStroke} strokeWidth="0.7" />

        {/* ── Minimalist architectural perspective building frame ── */}
        {/* Main upper roof slab */}
        <Polygon points="205,162 292,135 374,160 288,186" stroke={blueprintStroke} strokeWidth="0.9" />
        <Line x1="205" y1="162" x2="205" y2="170" stroke={blueprintStroke} strokeWidth="0.85" />
        <Line x1="205" y1="170" x2="288" y2="194" stroke={blueprintStroke} strokeWidth="0.85" />

        {/* Vertical columns & glazing mullions */}
        <Line x1="205" y1="170" x2="205" y2="216" stroke={blueprintStroke} strokeWidth="0.85" />
        <Line x1="238" y1="158" x2="238" y2="208" stroke={blueprintStroke} strokeWidth="0.75" />
        <Line x1="265" y1="148" x2="265" y2="202" stroke={blueprintStroke} strokeWidth="0.75" />
        <Line x1="292" y1="135" x2="292" y2="296" stroke={blueprintStroke} strokeWidth="0.9" />
        <Line x1="322" y1="144" x2="322" y2="298" stroke={blueprintStroke} strokeWidth="0.8" />
        <Line x1="348" y1="152" x2="348" y2="300" stroke={blueprintStroke} strokeWidth="0.8" />
        <Line x1="374" y1="160" x2="374" y2="302" stroke={blueprintStroke} strokeWidth="0.85" />

        {/* Cantilevered middle balcony jutting left */}
        <Polygon points="154,216 280,186 364,208 238,240" stroke={blueprintStroke} strokeWidth="0.9" />
        <Line x1="154" y1="216" x2="154" y2="246" stroke={blueprintStroke} strokeWidth="0.85" />
        <Line x1="154" y1="246" x2="238" y2="266" stroke={blueprintStroke} strokeWidth="0.85" />
        <Line x1="238" y1="240" x2="238" y2="266" stroke={blueprintStroke} strokeWidth="0.85" />
        <Line x1="238" y1="266" x2="364" y2="236" stroke={blueprintStroke} strokeWidth="0.85" />
        <Line x1="196" y1="226" x2="196" y2="256" stroke={blueprintStroke} strokeWidth="0.75" />

        {/* Lower structural bay & ground perspective */}
        <Line x1="220" y1="262" x2="220" y2="302" stroke={blueprintStroke} strokeWidth="0.8" />
        <Line x1="254" y1="262" x2="254" y2="298" stroke={blueprintStroke} strokeWidth="0.8" />
        <Line x1="220" y1="292" x2="392" y2="268" stroke={blueprintStroke} strokeWidth="0.8" />
        <Line x1="140" y1="310" x2="392" y2="292" stroke={blueprintStroke} strokeWidth="0.8" />
        <Line x1="185" y1="326" x2="392" y2="308" stroke={blueprintStroke} strokeWidth="0.75" />
        <Line x1="292" y1="296" x2="170" y2="334" stroke={blueprintStroke} strokeWidth="0.75" />

        {/* ── Bottom-left faint contour lines ── */}
        <Path d="M-10 610 C28 604, 62 620, 80 656 C98 692, 90 740, 118 788 C136 818, 160 838, 188 855" stroke={contourStroke} strokeWidth="0.9" />
        <Path d="M-10 632 C22 626, 52 642, 68 674 C84 706, 78 750, 102 794 C118 822, 140 840, 164 855" stroke={contourStroke} strokeWidth="0.9" />
        <Path d="M-10 654 C16 648, 42 664, 56 692 C70 722, 66 760, 86 800 C100 826, 120 842, 140 855" stroke={contourStroke} strokeWidth="0.9" />
        <Path d="M-10 676 C10 672, 32 686, 44 710 C56 738, 54 770, 70 806 C82 830, 100 844, 116 855" stroke={contourStroke} strokeWidth="0.9" />
      </Svg>
    </View>
  );
};
