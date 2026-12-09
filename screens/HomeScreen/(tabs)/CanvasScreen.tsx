import React, { useState, useRef, useCallback, useEffect, Children } from 'react';
import { usePhaseTimer } from '../../../hooks/usePhaseTimer';
import { usePresence } from '../../../hooks/usePresence';
import { useCachedUserStats } from '../../../hooks/useCachedUserStats';
import { View, TouchableOpacity, StyleSheet, Alert, Text, Modal, Platform, useWindowDimensions } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { collection, query, orderBy, limit, onSnapshot } from "firebase/firestore";
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useFocusEffect } from '@react-navigation/native';
import { StatusBar } from 'expo-status-bar';
import * as ScreenOrientation from 'expo-screen-orientation';
import { db, getCallableFunction } from '../../../firebaseConfig';
import AntDesign from '@expo/vector-icons/AntDesign';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import type { DrawingCanvasRef } from 'drawing-canvas';
import { colors } from '../../../theme/colors';
import { getStreakColor, hasUnlock } from '../../../theme/unlocks';
import FeatureTip from '../../../components/FeatureTip';
import CowLoader from '../../../components/CowLoader';

// Android-only imports — not evaluated on iOS
let Canvas: any, Path: any, Skia: any, Rect: any;
let Gesture: any, GestureDetector: any;
let runOnJS: any;
if (Platform.OS !== 'ios') {
  const skia = require('@shopify/react-native-skia');
  Canvas = skia.Canvas;
  Path = skia.Path;
  Skia = skia.Skia;
  Rect = skia.Rect;
  const rngh = require('react-native-gesture-handler');
  Gesture = rngh.Gesture;
  GestureDetector = rngh.GestureDetector;
  const reanimated = require('react-native-reanimated');
  runOnJS = reanimated.runOnJS;
}

type AddImageResponse = { data: { message: string } };

export default function CanvasScreen() {
  const { width, height } = useWindowDimensions();
  const isLandscape = width > height;
  const insets = useSafeAreaInsets();
  const { phase, countdown } = usePhaseTimer();
  const { presence, refresh: refreshPresence } = usePresence();
  const [isVisible, setIsVisible] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [word, setWord] = useState<string | null>(null);
  const { stats, refresh: refreshStats } = useCachedUserStats();
  const { currentStreak, paletteAvailable, freezesAvailable } = stats;
  const [selectedColor, setSelectedColor] = useState('#000000');
  // Eraser is a white brush over the opaque-white canvas (unlocked at 21-day
  // streak). No native change needed — it reuses the existing strokeColor path.
  const [eraserActive, setEraserActive] = useState(false);
  const eraserUnlocked = hasUnlock(currentStreak, 'eraser');
  const ERASER_COLOR = '#FFFFFF';
  const [orientationLocked, setOrientationLocked] = useState(false);
  const [canvasLayout, setCanvasLayout] = useState({ width: 0, height: 0 });
  const [palettePopoverOpen, setPalettePopoverOpen] = useState(false);
  const [themePopoverOpen, setThemePopoverOpen] = useState(false);

  const PALETTE = ['#000000', '#800000', '#0047AB', '#50C878', '#FF7800', '#6B2FA0'];

  const paletteHint = (() => {
    if (paletteAvailable) return '🎨 Colours unlocked!';
    const remaining = Math.max(1, 3 - currentStreak);
    return `🎨 ${remaining} more day${remaining === 1 ? '' : 's'} to unlock colours`;
  })();

  // iOS native canvas ref
  const nativeCanvasRef = useRef<DrawingCanvasRef>(null);

  // Android Skia ref
  const skiaRef = useRef<any>(null);
  const currentPath = useRef<any>(null);
  const currentColor = useRef<string>('#000000');
  const [paths, setPaths] = useState<{ path: any; color: string }[]>([]);

  const updatePaths = useCallback((newPath: any, color: string) => {
    setPaths((prevState) => [...prevState, { path: newPath, color }]);
  }, []);

  const drawGesture = Platform.OS !== 'ios'
    ? Gesture.Pan()
        .runOnJS(true)
        .minDistance(0)
        .onStart(({ x, y }: { x: number; y: number }) => {
          currentPath.current = Skia.Path.Make();
          currentPath.current.moveTo(x, y);
          runOnJS(updatePaths)(currentPath.current, currentColor.current);
        })
        .onUpdate(({ x, y }: { x: number; y: number }) => {
          if (currentPath.current) {
            const lastP = currentPath.current.getLastPt();
            const xMid = (lastP.x + x) / 2;
            const yMid = (lastP.y + y) / 2;
            currentPath.current.quadTo(lastP.x, lastP.y, xMid, yMid);
            setPaths((prev) => [...prev]);
          }
        })
    : null;

  const clearCanvas = () => {
    if (Platform.OS === 'ios') {
      nativeCanvasRef.current?.clear();
    } else {
      setPaths([]);
    }
  };

  const getBase64Snapshot = async (): Promise<string> => {
    if (Platform.OS === 'ios') {
      return nativeCanvasRef.current!.makeImageSnapshot();
    } else {
      const image = skiaRef.current?.makeImageSnapshot();
      return image.encodeToBase64();
    }
  };

  const addImageToDB = async (imageBase64: string) => {
    try {
      const addImage = getCallableFunction("addImageToDB") as unknown as (params: { imageBase64: string }) => Promise<AddImageResponse>;
      const response = await addImage({ imageBase64 });
      Alert.alert("Success", response.data.message);
      clearCanvas();
      refreshStats();
      refreshPresence();
    } catch (error) {
      Alert.alert("Submission Failed", error.message || "Error submitting drawing");
    }
  };

  const captureCanvas = () => {
    Alert.alert(
      "Submit Drawing?",
      "You can only submit one drawing per day.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Submit",
          style: "default",
          onPress: async () => {
            setIsSubmitting(true);
            try {
              const base64 = await getBase64Snapshot();
              await addImageToDB(base64);
            } finally {
              setIsSubmitting(false);
            }
          },
        },
      ]
    );
  };

  useFocusEffect(
    useCallback(() => {
      ScreenOrientation.unlockAsync().catch(() => {});
      setOrientationLocked(false);
      return () => {
        ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
      };
    }, [])
  );

  const toggleOrientationLock = async () => {
    try {
      if (orientationLocked) {
        await ScreenOrientation.unlockAsync();
        setOrientationLocked(false);
        return;
      }
      const lockTo = isLandscape
        ? ScreenOrientation.OrientationLock.LANDSCAPE
        : ScreenOrientation.OrientationLock.PORTRAIT_UP;
      await ScreenOrientation.lockAsync(lockTo);
      setOrientationLocked(true);
    } catch {
      // best-effort — ignore if the OS refuses (e.g., during transitions)
    }
  };

  useEffect(() => {
    const checkTutorialStatus = async () => {
      try {
        const fetchUserAndCheckTutorial = getCallableFunction("fetchUserAndCheckTutorial");
        const response = await fetchUserAndCheckTutorial({}) as { data: { hasSeenTutorial: boolean } };
        setIsVisible(!response.data.hasSeenTutorial);
      } catch (error) {
      }
    };
    checkTutorialStatus();
  }, []);

  const handleModalClose = async () => {
    setIsVisible(false);
    try {
      const updateTutorialStatus = getCallableFunction("updateTutorialStatus");
      await updateTutorialStatus({});
    } catch (error) {
    }
  };

  useEffect(() => {
    const unsubscribe = onSnapshot(
      query(
        collection(db, 'themes_today'),
        orderBy('timestamp', 'desc'),
        limit(1)
      ),
      (snapshot) => {
        if (!snapshot.empty) {
          const wordDoc = snapshot.docs[0];
          setWord(wordDoc.data().word);
        }
      },
      (error) => {
      }
    );
    return () => unsubscribe();
  }, []);

  const renderCanvas = () => {
    if (Platform.OS === 'ios') {
      const { DrawingCanvas } = require('drawing-canvas');
      return (
        <DrawingCanvas
          ref={nativeCanvasRef}
          style={styles.canvas}
          strokeColor={eraserActive ? ERASER_COLOR : selectedColor}
        />
      );
    }
    return (
      <GestureDetector gesture={drawGesture}>
        <Canvas style={styles.canvas} ref={skiaRef}>
          <Rect x={0} y={0} width={canvasLayout.width} height={canvasLayout.height} color="white" />
          {Children.toArray(paths.map((entry, index) => (
            <Path
              key={index}
              path={entry.path}
              strokeWidth={5}
              style="stroke"
              color={entry.color}
            />
          )))}
        </Canvas>
      </GestureDetector>
    );
  };

  const lockButton = (
    <TouchableOpacity
      onPress={toggleOrientationLock}
      style={[styles.lockButton, orientationLocked && styles.lockButtonActive]}
      accessibilityRole="button"
      accessibilityLabel={orientationLocked ? 'Unlock orientation' : 'Lock orientation'}
      hitSlop={10}
    >
      <MaterialIcons
        name={orientationLocked ? 'screen-lock-rotation' : 'screen-rotation'}
        size={18}
        color={orientationLocked ? colors.white : colors.navy}
      />
    </TouchableOpacity>
  );

  const streakBadgeEl = currentStreak > 0 ? (
    <View pointerEvents="none" style={styles.streakBadge}>
      <Text style={[styles.streakText, getStreakColor(currentStreak) ? { color: getStreakColor(currentStreak) } : null]}>🔥 {currentStreak}</Text>
    </View>
  ) : null;

  const freezeBadgeEl = freezesAvailable > 0 ? (
    <TouchableOpacity
      onPress={() => Alert.alert(
        "❄️ Streak Freeze",
        "If you miss a day, your freeze automatically saves your streak. Capped at 1 — a new freeze becomes available 7 days after you use yours."
      )}
      style={[styles.streakBadge, styles.freezeBadge]}
    >
      <Text style={styles.streakText}>❄️ {freezesAvailable}</Text>
    </TouchableOpacity>
  ) : null;

  const presencePillEl = presence.doodlersToday > 0 ? (
    <View pointerEvents="none" style={styles.presencePill}>
      <Text style={styles.presenceText}>
        🎨 {presence.doodlersToday} doodling today
      </Text>
    </View>
  ) : null;

  const presencePillCompactEl = presence.doodlersToday > 0 ? (
    <View pointerEvents="none" style={styles.presencePillCompact}>
      <Text style={styles.presenceTextCompact}>🎨 {presence.doodlersToday}</Text>
    </View>
  ) : null;

  // Single-chip palette trigger for landscape — taps open the popover.
  const collapsedPaletteChip = (
    <TouchableOpacity
      onPress={() => setPalettePopoverOpen(true)}
      style={[
        styles.collapsedPaletteChip,
        { backgroundColor: eraserActive ? colors.surfaceMuted : selectedColor },
      ]}
      accessibilityRole="button"
      accessibilityLabel="Open colour palette"
    >
      {eraserActive ? (
        <MaterialCommunityIcons name="eraser" size={18} color={colors.textSecondary} />
      ) : null}
      <View style={styles.collapsedPaletteChipBadge}>
        <AntDesign name="down" size={9} color={colors.white} />
      </View>
    </TouchableOpacity>
  );

  const themeChipCompact = (
    <View style={styles.themeChipWrapper}>
      <TouchableOpacity
        onPress={() => setThemePopoverOpen(true)}
        style={styles.themeChip}
        accessibilityRole="button"
        accessibilityLabel="Show today's theme"
      >
        <MaterialCommunityIcons name="lightbulb-outline" size={14} color={colors.navy} />
        <Text style={styles.themeChipLabel}>Theme</Text>
      </TouchableOpacity>
      <Text style={styles.countdownTextCompact} numberOfLines={1}>
        {phase === 'drawing' && countdown}
        {phase === 'voting' && `Voting · ${countdown}`}
        {phase === 'results' && 'Results!'}
      </Text>
    </View>
  );

  const submitIconButton = phase === 'drawing' ? (
    <TouchableOpacity
      onPress={captureCanvas}
      style={styles.submitIconButton}
      accessibilityLabel="Submit drawing"
    >
      <MaterialIcons name="check-circle" size={26} color={colors.white} />
    </TouchableOpacity>
  ) : (
    <View
      style={[styles.submitIconButton, styles.submitButtonDisabled]}
      accessibilityLabel="Submissions closed for today"
    >
      <MaterialIcons name="lock-outline" size={22} color={colors.white} />
    </View>
  );

  const paletteSwatches = (
    <>
      {PALETTE.map((color, index) => {
        const isBlack = index === 0;
        const locked = !paletteAvailable && !isBlack;
        return (
          <TouchableOpacity
            key={color}
            disabled={locked}
            onPress={() => {
              setEraserActive(false);
              setSelectedColor(color);
              currentColor.current = color;
            }}
            style={[
              styles.swatch,
              { backgroundColor: locked ? colors.textDisabled : color },
              !locked && !eraserActive && selectedColor === color && styles.swatchSelected,
            ]}
          >
            {locked && (
              <AntDesign name="lock" size={12} color={colors.white} style={styles.lockIcon} />
            )}
          </TouchableOpacity>
        );
      })}
      <TouchableOpacity
        disabled={!eraserUnlocked}
        onPress={() => {
          setEraserActive(true);
          currentColor.current = ERASER_COLOR;
        }}
        style={[
          styles.swatch,
          styles.eraserSwatch,
          eraserActive && styles.swatchSelected,
        ]}
        accessibilityLabel={eraserUnlocked ? 'Eraser' : 'Eraser locked'}
      >
        <MaterialCommunityIcons
          name="eraser"
          size={16}
          color={eraserUnlocked ? colors.textSecondary : colors.textDisabled}
        />
        {!eraserUnlocked && (
          <View style={styles.eraserLockBadge}>
            <AntDesign name="lock" size={9} color={colors.white} />
          </View>
        )}
      </TouchableOpacity>
    </>
  );

  const deleteButtonEl = (
    <TouchableOpacity
      onPress={clearCanvas}
      style={styles.deleteButton}
      accessibilityLabel="Clear canvas"
    >
      <AntDesign name="delete" size={20} color={colors.textMuted} />
    </TouchableOpacity>
  );

  const themeBlock = (
    <View style={styles.themeWrapper}>
      <Text style={styles.themeLabel}>Today's theme</Text>
      <Text style={styles.themeText}>{word || "Loading..."}</Text>
      <Text style={styles.countdownText}>
        {phase === 'drawing' && `Drawing closes in ${countdown}`}
        {phase === 'voting' && `Voting open · Results in ${countdown}`}
        {phase === 'results' && 'Results are in!'}
      </Text>
    </View>
  );

  const submitButtonEl = phase === 'drawing' ? (
    <TouchableOpacity
      onPress={captureCanvas}
      style={styles.submitButton}
      accessibilityLabel="Submit drawing"
    >
      <MaterialIcons name="check-circle" size={18} color={colors.white} />
      <Text style={styles.submitButtonText}>Submit</Text>
    </TouchableOpacity>
  ) : (
    <View
      style={[styles.submitButton, styles.submitButtonDisabled]}
      accessibilityLabel="Submissions closed for today"
    >
      <MaterialIcons name="lock-outline" size={18} color={colors.white} />
      <Text style={styles.submitButtonText}>Closed</Text>
    </View>
  );

  const tipEl = (
    <FeatureTip
      tipId="canvas-lock-tip-2"
      style={styles.orientationTip}
      title="Lock the rotation"
      text="Pick portrait or landscape, then tap the rotate icon to lock it in while you draw."
    />
  );

  const eraserTipEl = eraserUnlocked ? (
    <FeatureTip
      tipId="eraser-unlocked-2"
      style={styles.eraserTip}
      arrow={isLandscape ? 'none' : 'down'}
      title="🎉 Eraser unlocked!"
      text="You hit a 21-day streak — tap the eraser in your palette to rub out mistakes."
    />
  ) : null;

  const onCanvasLayout = (e: any) => {
    const { width: w, height: h } = e.nativeEvent.layout;
    if (w !== canvasLayout.width || h !== canvasLayout.height) {
      setCanvasLayout({ width: w, height: h });
    }
  };

  const renderPortrait = () => (
    <>
      <View style={styles.topRow}>
        <View style={styles.topRowSide}>{presencePillEl}</View>
        {lockButton}
        <View style={[styles.topRowSide, styles.topRowRight]}>
          {streakBadgeEl}
          {freezeBadgeEl}
        </View>
      </View>

      {tipEl}

      <View style={styles.canvasArea}>
        <View style={styles.canvasFrame} onLayout={onCanvasLayout}>
          {renderCanvas()}
        </View>
      </View>

      {eraserTipEl}

      <View style={styles.paletteRow}>{paletteSwatches}</View>
      <View style={styles.paletteHintWrap}>
        <Text style={styles.paletteHintText}>{paletteHint}</Text>
      </View>

      <View style={styles.swatchContainer}>
        {deleteButtonEl}
        {themeBlock}
        {submitButtonEl}
      </View>
    </>
  );

  const renderLandscape = () => (
    <View style={styles.landscapeRoot}>
      <View style={styles.leftSidebar}>
        {lockButton}
        {streakBadgeEl}
        {freezeBadgeEl}
        <View style={{ flex: 1 }} />
        {presencePillCompactEl}
      </View>

      <View style={styles.landscapeCanvasColumn}>
        {tipEl}
        <FeatureTip
          tipId="canvas-palette-collapsed-2"
          style={styles.orientationTip}
          title="Tap the colour chip"
          text="Your palette lives in the side panel — tap the colour to pick a different one or the eraser."
        />
        <FeatureTip
          tipId="canvas-theme-tappable-3"
          style={styles.orientationTip}
          title="Tap Theme to see the word"
          text="Tap to reveal what you're drawing today."
        />
        <View style={styles.canvasArea}>
          <View style={styles.canvasFrame} onLayout={onCanvasLayout}>
            {renderCanvas()}
          </View>
        </View>
        {eraserTipEl}
      </View>

      <View style={styles.rightSidebar}>
        {collapsedPaletteChip}
        {themeChipCompact}
        {deleteButtonEl}
        {submitIconButton}
      </View>
    </View>
  );

  return (
    <>
      <GestureHandlerRootView>
        <SafeAreaView style={{ flex: 1 }} edges={['top', 'left', 'right']}>
          {isLandscape ? renderLandscape() : renderPortrait()}

          <Modal
            visible={themePopoverOpen}
            transparent
            animationType="fade"
            supportedOrientations={['portrait', 'landscape']}
            onRequestClose={() => setThemePopoverOpen(false)}
          >
            <TouchableOpacity
              style={styles.palettePopoverBackdrop}
              activeOpacity={1}
              onPress={() => setThemePopoverOpen(false)}
            >
              <TouchableOpacity
                style={styles.themePopoverCard}
                activeOpacity={1}
                onPress={() => {}}
              >
                <Text style={styles.themeLabel}>Today's theme</Text>
                <Text style={styles.themePopoverWord}>{word || "Loading…"}</Text>
                <Text style={styles.themePopoverCountdown}>
                  {phase === 'drawing' && `Drawing closes in ${countdown}`}
                  {phase === 'voting' && `Voting open · Results in ${countdown}`}
                  {phase === 'results' && 'Results are in!'}
                </Text>
              </TouchableOpacity>
            </TouchableOpacity>
          </Modal>

          <Modal
            visible={palettePopoverOpen}
            transparent
            animationType="fade"
            supportedOrientations={['portrait', 'landscape']}
            onRequestClose={() => setPalettePopoverOpen(false)}
          >
            <TouchableOpacity
              style={styles.palettePopoverBackdrop}
              activeOpacity={1}
              onPress={() => setPalettePopoverOpen(false)}
            >
              <TouchableOpacity
                style={styles.palettePopoverCard}
                activeOpacity={1}
                onPress={() => {}}
              >
                <View style={styles.palettePopoverRow}>
                  {PALETTE.map((color, index) => {
                    const isBlack = index === 0;
                    const locked = !paletteAvailable && !isBlack;
                    return (
                      <TouchableOpacity
                        key={color}
                        disabled={locked}
                        onPress={() => {
                          setEraserActive(false);
                          setSelectedColor(color);
                          currentColor.current = color;
                          setPalettePopoverOpen(false);
                        }}
                        style={[
                          styles.swatch,
                          { backgroundColor: locked ? colors.textDisabled : color },
                          !locked && !eraserActive && selectedColor === color && styles.swatchSelected,
                        ]}
                      >
                        {locked && (
                          <AntDesign name="lock" size={12} color={colors.white} style={styles.lockIcon} />
                        )}
                      </TouchableOpacity>
                    );
                  })}
                  <TouchableOpacity
                    disabled={!eraserUnlocked}
                    onPress={() => {
                      setEraserActive(true);
                      currentColor.current = ERASER_COLOR;
                      setPalettePopoverOpen(false);
                    }}
                    style={[
                      styles.swatch,
                      styles.eraserSwatch,
                      eraserActive && styles.swatchSelected,
                    ]}
                  >
                    <MaterialCommunityIcons
                      name="eraser"
                      size={16}
                      color={eraserUnlocked ? colors.textSecondary : colors.textDisabled}
                    />
                    {!eraserUnlocked && (
                      <View style={styles.eraserLockBadge}>
                        <AntDesign name="lock" size={9} color={colors.white} />
                      </View>
                    )}
                  </TouchableOpacity>
                </View>
                <Text style={styles.paletteHintText}>{paletteHint}</Text>
              </TouchableOpacity>
            </TouchableOpacity>
          </Modal>

          <Modal
            visible={isSubmitting}
            transparent
            animationType="fade"
            supportedOrientations={['portrait', 'landscape']}
          >
            <View style={styles.submittingOverlay}>
              <CowLoader size={96} />
              <Text style={styles.submittingText}>Submitting your drawing…</Text>
            </View>
          </Modal>

          <Modal
            visible={isVisible}
            transparent={true}
            animationType="fade"
            supportedOrientations={['portrait', 'landscape']}
          >
            <View style={styles.modalOverlay}>
              <View style={styles.modalContent}>
                <Text style={styles.titleText}>Welcome to Doodle of the Day</Text>
                <Text style={styles.modalLead}>One theme, one drawing, every day.</Text>
                <View style={styles.modalBullets}>
                  <Text style={styles.modalBullet}>
                    • Draw before <Text style={styles.modalStrong}>14:00 UK</Text> — one submission per day.
                  </Text>
                  <Text style={styles.modalBullet}>
                    • Vote in your room before <Text style={styles.modalStrong}>20:00</Text> — one vote, and it's final.
                  </Text>
                  <Text style={styles.modalBullet}>
                    • Winners are revealed at <Text style={styles.modalStrong}>20:00</Text>.
                  </Text>
                </View>
                <Text style={styles.modalFootnote}>
                  The canvas starts in black ink — keep your daily streak to unlock colours and an eraser.
                </Text>
                <TouchableOpacity onPress={handleModalClose} style={styles.modalButton}>
                  <Text style={styles.buttonText}>Got it</Text>
                </TouchableOpacity>
              </View>
            </View>
          </Modal>
        </SafeAreaView>
      </GestureHandlerRootView>
      <StatusBar style="auto" />
    </>
  );
}

const styles = StyleSheet.create({
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 4,
    gap: 8,
  },
  topRowSide: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  topRowRight: {
    justifyContent: 'flex-end',
  },
  lockButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.navyAlpha08,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lockButtonActive: {
    backgroundColor: colors.navy,
  },
  canvasArea: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  canvasFrame: {
    flex: 1,
    width: '100%',
    alignSelf: 'center',
    backgroundColor: 'white',
  },
  canvas: {
    flex: 1,
  },
  landscapeRoot: {
    flex: 1,
    flexDirection: 'row',
  },
  leftSidebar: {
    width: 60,
    paddingVertical: 8,
    paddingHorizontal: 8,
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.surface,
    borderRightWidth: 1,
    borderRightColor: colors.border,
  },
  landscapeCanvasColumn: {
    flex: 1,
    flexDirection: 'column',
  },
  rightSidebar: {
    width: 96,
    paddingVertical: 10,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'space-evenly',
    backgroundColor: colors.surface,
    borderLeftWidth: 1,
    borderLeftColor: colors.border,
  },
  collapsedPaletteChip: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 2,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  collapsedPaletteChipBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: colors.navy,
    alignItems: 'center',
    justifyContent: 'center',
  },
  themeChipWrapper: {
    alignItems: 'center',
    width: '100%',
    gap: 4,
  },
  themeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
    backgroundColor: colors.navyAlpha08,
  },
  themeChipLabel: {
    fontFamily: 'Poppins_700Bold',
    fontSize: 12,
    color: colors.navy,
  },
  themePopoverCard: {
    backgroundColor: colors.surface,
    borderRadius: 18,
    paddingVertical: 24,
    paddingHorizontal: 28,
    maxWidth: '85%',
    shadowColor: colors.shadow,
    shadowOpacity: 0.2,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 8,
    alignItems: 'center',
    gap: 6,
  },
  themePopoverWord: {
    fontFamily: 'Poppins_700Bold',
    fontSize: 24,
    color: colors.textPrimary,
    textAlign: 'center',
    marginVertical: 4,
  },
  themePopoverCountdown: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 13,
    color: colors.textMuted,
    textAlign: 'center',
  },
  countdownTextCompact: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 9,
    color: colors.textMuted,
    textAlign: 'center',
    marginTop: 1,
  },
  submitIconButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.navy,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: colors.shadow,
    shadowOpacity: 0.12,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  presencePillCompact: {
    backgroundColor: colors.navyAlpha06,
    borderRadius: 10,
    paddingHorizontal: 6,
    paddingVertical: 3,
  },
  presenceTextCompact: {
    fontFamily: 'Poppins_700Bold',
    fontSize: 11,
    color: colors.textSecondary,
  },
  rightSidebarActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
  },
  palettePopoverBackdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.scrim50,
  },
  palettePopoverCard: {
    backgroundColor: colors.surface,
    borderRadius: 18,
    paddingVertical: 16,
    paddingHorizontal: 20,
    shadowColor: colors.shadow,
    shadowOpacity: 0.2,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 8,
    alignItems: 'center',
    gap: 10,
  },
  palettePopoverRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  swatchContainer: {
    flexDirection: "row",
    height: 68,
    paddingHorizontal: 16,
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  submitButton: {
    backgroundColor: colors.navy,
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 22,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    shadowColor: colors.shadow,
    shadowOpacity: 0.12,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  submitButtonText: {
    color: colors.white,
    fontSize: 14,
    fontFamily: 'Poppins_700Bold',
  },
  submitButtonDisabled: {
    backgroundColor: colors.textPlaceholder,
    shadowOpacity: 0,
    elevation: 0,
  },
  deleteButton: {
    padding: 8,
    borderRadius: 8,
    backgroundColor: 'transparent',
  },
  themeWrapper: {
    alignItems: 'center',
    paddingHorizontal: 4,
  },
  themeLabel: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 11,
    color: colors.textMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  buttonText: {
    color: colors.white,
    fontSize: 16,
    fontFamily: 'Poppins_700Bold',
  },
  modalOverlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colors.scrim50,
  },
  submittingOverlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colors.scrim50,
    gap: 16,
  },
  submittingText: {
    fontFamily: 'Poppins_700Bold',
    fontSize: 16,
    color: colors.white,
  },
  modalContent: {
    width: '80%',
    maxWidth: 460,
    padding: 28,
    backgroundColor: colors.surface,
    borderRadius: 16,
    alignItems: 'stretch',
  },
  titleText: {
    fontSize: 20,
    textAlign: 'center',
    fontFamily: 'Poppins_700Bold',
    color: colors.textPrimary,
    marginBottom: 4,
  },
  modalLead: {
    fontSize: 14,
    textAlign: 'center',
    fontFamily: 'Poppins_400Regular',
    color: colors.textMuted,
    marginBottom: 20,
  },
  modalBullets: {
    gap: 10,
    marginBottom: 20,
  },
  modalBullet: {
    fontSize: 14,
    fontFamily: 'Poppins_400Regular',
    lineHeight: 22,
    color: colors.textPrimary,
  },
  modalStrong: {
    fontFamily: 'Poppins_700Bold',
    color: colors.textPrimary,
  },
  modalFootnote: {
    fontSize: 13,
    fontFamily: 'Poppins_400Regular',
    lineHeight: 20,
    color: colors.textSecondary,
    textAlign: 'center',
    marginBottom: 24,
    paddingTop: 16,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  themeText: {
    fontFamily: 'Poppins_700Bold',
    textAlign: 'center',
    fontSize: 15,
    color: colors.textPrimary,
  },
  countdownText: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 10,
    color: colors.textMuted,
    textAlign: 'center',
    marginTop: 1,
  },
  eraserTip: {
    marginHorizontal: 16,
    marginBottom: 4,
  },
  orientationTip: {
    marginHorizontal: 16,
    marginTop: 4,
    marginBottom: 4,
  },
  paletteRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  swatch: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  swatchSelected: {
    borderColor: colors.navy,
    transform: [{ scale: 1.2 }],
  },
  lockIcon: {
    position: 'absolute',
  },
  eraserSwatch: {
    backgroundColor: colors.surfaceMuted,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  eraserLockBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: colors.textMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  paletteHintWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingBottom: 8,
    minHeight: 24,
    backgroundColor: colors.surface,
  },
  paletteHintText: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 12,
    color: colors.textMuted,
  },
  presencePill: {
    backgroundColor: colors.navyAlpha06,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  presenceText: {
    fontFamily: 'Poppins_400Regular',
    fontSize: 12,
    color: colors.textSecondary,
  },
  streakBadge: {
    backgroundColor: colors.navyAlpha08,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  freezeBadge: {
    backgroundColor: colors.freezeIce,
  },
  streakText: {
    fontFamily: 'Poppins_700Bold',
    fontSize: 13,
    color: colors.navy,
  },
  modalButton: {
    backgroundColor: colors.navy,
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: 10,
    alignSelf: 'center',
  },
});
