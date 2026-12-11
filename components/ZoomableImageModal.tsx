import React, { useEffect, useState } from 'react';
import { Modal, View, Image, Text, StyleSheet, Pressable, useWindowDimensions } from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, { useSharedValue, useAnimatedStyle, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../theme/colors';

const MAX_SCALE = 5;
const DOUBLE_TAP_SCALE = 2.5;

type Props = {
  uri: string | null;
  onClose: () => void;
};

/**
 * Full-screen drawing viewer: the image is fitted to the screen at its real
 * aspect ratio, and can be pinch-zoomed (around the fingers), panned while
 * zoomed, and double-tapped to zoom in/out. A single tap while not zoomed,
 * the X button, or the Android back button closes it.
 */
export default function ZoomableImageModal({ uri, onClose }: Props) {
  const { width: winW, height: winH } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);

  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const savedTx = useSharedValue(0);
  const savedTy = useSharedValue(0);
  const boxW = useSharedValue(0);
  const boxH = useSharedValue(0);
  // Measured size of the gesture area (the image is centred in it).
  const stageW = useSharedValue(winW);
  const stageH = useSharedValue(winH);

  // Fit the image inside the screen (minus room for the close button and hint).
  useEffect(() => {
    if (!uri) {
      setBox(null);
      return;
    }
    scale.value = 1;
    savedScale.value = 1;
    tx.value = 0;
    ty.value = 0;
    savedTx.value = 0;
    savedTy.value = 0;
    const maxW = winW - 16;
    const maxH = winH - insets.top - insets.bottom - 120;
    const fit = (w: number, h: number) => {
      const aspect = w / h;
      let displayW = maxW;
      let displayH = displayW / aspect;
      if (displayH > maxH) {
        displayH = maxH;
        displayW = displayH * aspect;
      }
      boxW.value = displayW;
      boxH.value = displayH;
      setBox({ w: displayW, h: displayH });
    };
    Image.getSize(uri, fit, () => fit(1, 1));
  }, [uri, winW, winH, insets.top, insets.bottom]);

  // Keep the zoomed image covering the screen edge it's dragged towards,
  // so you can't pan it off into empty space.
  const clampX = (x: number, s: number) => {
    'worklet';
    const max = Math.max(0, (boxW.value * s - stageW.value) / 2);
    return Math.min(max, Math.max(-max, x));
  };
  const clampY = (y: number, s: number) => {
    'worklet';
    const max = Math.max(0, (boxH.value * s - stageH.value) / 2);
    return Math.min(max, Math.max(-max, y));
  };

  const settle = () => {
    'worklet';
    if (scale.value <= 1) {
      scale.value = withTiming(1);
      tx.value = withTiming(0);
      ty.value = withTiming(0);
      savedScale.value = 1;
      savedTx.value = 0;
      savedTy.value = 0;
      return;
    }
    const cx = clampX(tx.value, scale.value);
    const cy = clampY(ty.value, scale.value);
    tx.value = withTiming(cx);
    ty.value = withTiming(cy);
    savedScale.value = scale.value;
    savedTx.value = cx;
    savedTy.value = cy;
  };

  // Focal points are relative to the full-screen gesture area; convert them
  // to offsets from its centre, which is where the image sits.
  const pinch = Gesture.Pinch()
    .onStart(() => {
      savedScale.value = scale.value;
      savedTx.value = tx.value;
      savedTy.value = ty.value;
    })
    .onUpdate((e) => {
      const next = Math.min(MAX_SCALE, Math.max(0.8, savedScale.value * e.scale));
      const fx = e.focalX - stageW.value / 2;
      const fy = e.focalY - stageH.value / 2;
      const ratio = next / savedScale.value;
      // Keep the content under the fingers fixed while scaling.
      tx.value = fx - (fx - savedTx.value) * ratio;
      ty.value = fy - (fy - savedTy.value) * ratio;
      scale.value = next;
    })
    .onEnd(settle);

  const pan = Gesture.Pan()
    .averageTouches(true)
    .onStart(() => {
      savedTx.value = tx.value;
      savedTy.value = ty.value;
    })
    .onUpdate((e) => {
      if (scale.value <= 1) return;
      tx.value = savedTx.value + e.translationX;
      ty.value = savedTy.value + e.translationY;
    })
    .onEnd(settle);

  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd((e) => {
      if (scale.value > 1) {
        scale.value = withTiming(1);
        tx.value = withTiming(0);
        ty.value = withTiming(0);
        savedScale.value = 1;
        savedTx.value = 0;
        savedTy.value = 0;
        return;
      }
      const fx = e.x - stageW.value / 2;
      const fy = e.y - stageH.value / 2;
      const nx = clampX(fx - fx * DOUBLE_TAP_SCALE, DOUBLE_TAP_SCALE);
      const ny = clampY(fy - fy * DOUBLE_TAP_SCALE, DOUBLE_TAP_SCALE);
      scale.value = withTiming(DOUBLE_TAP_SCALE);
      tx.value = withTiming(nx);
      ty.value = withTiming(ny);
      savedScale.value = DOUBLE_TAP_SCALE;
      savedTx.value = nx;
      savedTy.value = ny;
    });

  // Single tap closes, but only when not zoomed (so tapping around while
  // inspecting a detail doesn't dismiss the viewer).
  const singleTap = Gesture.Tap()
    .runOnJS(true)
    .onEnd(() => {
      if (scale.value <= 1.01) onClose();
    });

  const gesture = Gesture.Race(
    Gesture.Simultaneous(pinch, pan),
    Gesture.Exclusive(doubleTap, singleTap),
  );

  const imageStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: tx.value },
      { translateY: ty.value },
      { scale: scale.value },
    ] as const,
  }));

  return (
    <Modal
      visible={!!uri}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      {/* An RN Modal is a separate native root on Android, so gestures inside
          it need their own GestureHandlerRootView. */}
      <GestureHandlerRootView style={styles.root}>
        <GestureDetector gesture={gesture}>
          <View
            style={styles.stage}
            onLayout={(e) => {
              stageW.value = e.nativeEvent.layout.width;
              stageH.value = e.nativeEvent.layout.height;
            }}
          >
            {uri && box && (
              <Animated.View style={imageStyle}>
                <Image
                  source={{ uri }}
                  style={[styles.image, { width: box.w, height: box.h }]}
                  resizeMode="contain"
                />
              </Animated.View>
            )}
          </View>
        </GestureDetector>

        <Pressable
          onPress={onClose}
          hitSlop={12}
          accessibilityLabel="Close"
          style={[styles.closeButton, { top: insets.top + 12 }]}
        >
          <Ionicons name="close" size={26} color={colors.white} />
        </Pressable>

        <Text pointerEvents="none" style={[styles.hint, { bottom: insets.bottom + 20 }]}>
          Pinch or double-tap to zoom
        </Text>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.scrim85,
  },
  stage: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  image: {
    backgroundColor: colors.surface,
    borderRadius: 12,
  },
  closeButton: {
    position: 'absolute',
    right: 16,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.whiteAlpha08,
    justifyContent: 'center',
    alignItems: 'center',
  },
  hint: {
    position: 'absolute',
    alignSelf: 'center',
    fontFamily: 'Poppins_400Regular',
    fontSize: 13,
    color: colors.whiteAlpha50,
  },
});
