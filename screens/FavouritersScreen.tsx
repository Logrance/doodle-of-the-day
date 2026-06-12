import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View, Text, FlatList, Image, StyleSheet, TouchableOpacity, Alert,
} from 'react-native';
import {
  GestureHandlerRootView,
  Swipeable,
} from 'react-native-gesture-handler';
import { useNavigation } from '@react-navigation/native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Ionicons from '@expo/vector-icons/Ionicons';
import CowLoader from '../components/CowLoader';
import FeatureTip from '../components/FeatureTip';
import { auth, getCallableFunction } from '../firebaseConfig';
import { colors } from '../theme/colors';

type Favouriter = {
  id: string;
  username: string | null;
  avatarUrl: string | null;
  createdAt: number;
};

const FAVOURITERS_SCHEMA_VERSION = 1;
const favouritersCacheKey = (uid: string) =>
  `favouriters:v${FAVOURITERS_SCHEMA_VERSION}:${uid}`;

const isFavouriter = (v: unknown): v is Favouriter =>
  !!v && typeof v === 'object' &&
  typeof (v as Favouriter).id === 'string' &&
  (typeof (v as Favouriter).username === 'string' || (v as Favouriter).username === null) &&
  (typeof (v as Favouriter).avatarUrl === 'string' || (v as Favouriter).avatarUrl === null) &&
  typeof (v as Favouriter).createdAt === 'number';

const isFavouritersArray = (v: unknown): v is Favouriter[] =>
  Array.isArray(v) && v.every(isFavouriter);

const writeFavouritersCache = (list: Favouriter[]) => {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  AsyncStorage.setItem(favouritersCacheKey(uid), JSON.stringify(list)).catch(() => {});
};

function formatRelative(ms: number): string {
  const diff = Date.now() - ms;
  if (diff < 60_000) return 'Just now';
  const mins = Math.floor(diff / 60_000);
  if (mins < 60) return `${mins} min${mins === 1 ? '' : 's'} ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} day${days === 1 ? '' : 's'} ago`;
  const weeks = Math.floor(days / 7);
  if (weeks < 5) return `${weeks} week${weeks === 1 ? '' : 's'} ago`;
  return new Date(ms).toLocaleDateString();
}

const FavouritersScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const [loading, setLoading] = useState(true);
  const [favouriters, setFavouriters] = useState<Favouriter[]>([]);
  // Track the open row so swiping a second row closes the first, and so we
  // can close the row after the user confirms the delete dialog.
  const openRowRef = useRef<Swipeable | null>(null);

  const refresh = useCallback(async () => {
    try {
      const getFavouriters = getCallableFunction('getFavouriters');
      const res = await getFavouriters({}) as { data: { favouriters: Favouriter[] } };
      const fresh = res.data.favouriters || [];
      setFavouriters(fresh);
      writeFavouritersCache(fresh);
    } catch {
      // Keep whatever's currently on screen on failure (cache or last good).
    }
  }, []);

  // Hydrate from cache instantly, then revalidate in the background.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const uid = auth.currentUser?.uid;
      if (!uid) {
        setLoading(false);
        return;
      }
      try {
        const cached = await AsyncStorage.getItem(favouritersCacheKey(uid));
        if (cached && !cancelled) {
          const parsed = JSON.parse(cached);
          if (isFavouritersArray(parsed)) {
            setFavouriters(parsed);
            setLoading(false);
          }
        }
      } catch {}
      if (!cancelled) {
        await refresh();
        if (!cancelled) setLoading(false);
      }
    })();
    const markFavouritersRead = getCallableFunction('markFavouritersRead');
    markFavouritersRead({}).catch(() => {});
    return () => { cancelled = true; };
  }, [refresh]);

  const handleDelete = (item: Favouriter, swipeRef: Swipeable | null) => {
    Alert.alert(
      'Remove from inbox?',
      `${item.username || 'This user'} will be removed from your inbox.`,
      [
        {
          text: 'Cancel',
          style: 'cancel',
          onPress: () => swipeRef?.close(),
        },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: async () => {
            // Optimistic remove — drop the row immediately, revert on error.
            setFavouriters((prev) => {
              const next = prev.filter((f) => f.id !== item.id);
              writeFavouritersCache(next);
              return next;
            });
            try {
              const deleteFavouriter = getCallableFunction('deleteFavouriter');
              await deleteFavouriter({ favouriterId: item.id });
            } catch (e: any) {
              setFavouriters((prev) => {
                const next = prev.some((f) => f.id === item.id)
                  ? prev
                  : [item, ...prev].sort((a, b) => b.createdAt - a.createdAt);
                writeFavouritersCache(next);
                return next;
              });
              Alert.alert("Couldn't remove", e?.message || 'Please try again.');
            }
          },
        },
      ],
    );
  };

  if (loading) {
    return (
      <View style={styles.centered}>
        <CowLoader size={64} />
      </View>
    );
  }

  if (favouriters.length === 0) {
    return (
      <View style={styles.centered}>
        <Text style={styles.emptyTitle}>Your inbox is empty</Text>
        <Text style={styles.emptySubtitle}>
          When someone adds you to their favourites, they'll show up here.
        </Text>
      </View>
    );
  }

  return (
    <GestureHandlerRootView style={styles.container}>
      <FlatList
        data={favouriters}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.listContent}
        ListHeaderComponent={
          <FeatureTip
            tipId="inbox-swipe-to-delete"
            style={styles.tip}
            title="Tidy your inbox"
            text="Swipe left on any item to remove it from your inbox."
          />
        }
        renderItem={({ item }) => {
          let swipeRef: Swipeable | null = null;
          const renderRightActions = () => (
            <TouchableOpacity
              style={styles.deleteAction}
              onPress={() => handleDelete(item, swipeRef)}
              activeOpacity={0.8}
            >
              <Ionicons name="trash-outline" size={22} color={colors.white} />
              <Text style={styles.deleteActionText}>Delete</Text>
            </TouchableOpacity>
          );
          return (
            <Swipeable
              ref={(r) => { swipeRef = r; }}
              renderRightActions={renderRightActions}
              onSwipeableOpen={() => {
                if (openRowRef.current && openRowRef.current !== swipeRef) {
                  openRowRef.current.close();
                }
                openRowRef.current = swipeRef;
              }}
              overshootRight={false}
            >
              <TouchableOpacity
                onPress={() => navigation.push('PublicProfileScreen', { userId: item.id })}
                activeOpacity={0.7}
                style={styles.row}
              >
                {item.avatarUrl ? (
                  <Image source={{ uri: item.avatarUrl }} style={styles.avatar} />
                ) : (
                  <View style={[styles.avatar, styles.avatarPlaceholder]}>
                    <Text style={styles.avatarLetter}>
                      {(item.username || 'D')[0].toUpperCase()}
                    </Text>
                  </View>
                )}
                <View style={styles.body}>
                  <Text style={styles.username} numberOfLines={1}>
                    {item.username || 'Unknown user'}
                  </Text>
                  <Text style={styles.subtitle}>added you to their favourites</Text>
                  <Text style={styles.timestamp}>{formatRelative(item.createdAt)}</Text>
                </View>
              </TouchableOpacity>
            </Swipeable>
          );
        }}
        showsVerticalScrollIndicator={false}
      />
    </GestureHandlerRootView>
  );
};

export default FavouritersScreen;

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.surfaceAlt },
  centered: {
    flex: 1, justifyContent: 'center', alignItems: 'center',
    paddingHorizontal: 32, backgroundColor: colors.surfaceAlt,
  },
  listContent: { padding: 16 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: 12,
    padding: 12,
    marginBottom: 10,
    shadowColor: colors.shadow,
    shadowOpacity: 0.06,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  avatar: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.surfaceMuted },
  avatarPlaceholder: { backgroundColor: colors.navy, alignItems: 'center', justifyContent: 'center' },
  avatarLetter: { fontFamily: 'Poppins_700Bold', fontSize: 18, color: colors.white },
  body: { flex: 1, marginLeft: 12 },
  username: { fontFamily: 'Poppins_700Bold', fontSize: 15, color: colors.textPrimary },
  subtitle: {
    fontFamily: 'Poppins_400Regular', fontSize: 12, color: colors.textMuted,
    marginTop: 1,
  },
  timestamp: {
    fontFamily: 'Poppins_400Regular', fontSize: 11, color: colors.textMuted,
    marginTop: 4,
  },
  emptyTitle: { fontFamily: 'Poppins_700Bold', fontSize: 18, color: colors.textPrimary, marginBottom: 8 },
  emptySubtitle: {
    fontFamily: 'Poppins_400Regular', fontSize: 14, color: colors.textMuted,
    textAlign: 'center', lineHeight: 22,
  },
  tip: { marginBottom: 12 },
  deleteAction: {
    backgroundColor: colors.danger,
    justifyContent: 'center',
    alignItems: 'center',
    width: 88,
    marginBottom: 10,
    borderRadius: 12,
  },
  deleteActionText: {
    fontFamily: 'Poppins_700Bold',
    fontSize: 12,
    color: colors.white,
    marginTop: 4,
  },
});
