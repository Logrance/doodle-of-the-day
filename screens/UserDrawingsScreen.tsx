import { useEffect, useState } from "react";
import { View, Text, FlatList, Image, StyleSheet, Modal, TouchableWithoutFeedback, Dimensions, Alert } from "react-native";
import AsyncStorage from '@react-native-async-storage/async-storage';
import CowLoader from '../components/CowLoader';
import { auth, db, getCallableFunction } from "../firebaseConfig";
import { TouchableOpacity, GestureHandlerRootView } from 'react-native-gesture-handler';
import Entypo from '@expo/vector-icons/Entypo';
import Ionicons from '@expo/vector-icons/Ionicons';
import { collection, query, where, getDocs, orderBy, limit, startAfter, doc, getDoc } from "firebase/firestore";
import { Timestamp } from "firebase/firestore";
import { colors } from '../theme/colors';
import { drawingImageUri, shareDrawing } from '../theme/drawingImage';
import FeatureTip from '../components/FeatureTip';

interface Drawing {
    id: string;
    image?: string;
    imageUrl?: string;
    date: any;
    theme: string;
}

const MAX_FEATURED = 8;

const USER_DRAWINGS_SCHEMA_VERSION = 1;
const userDrawingsCacheKey = (uid: string) =>
  `userDrawings:v${USER_DRAWINGS_SCHEMA_VERSION}:${uid}`;
const featuredIdsCacheKey = (uid: string) =>
  `featuredIds:v${USER_DRAWINGS_SCHEMA_VERSION}:${uid}`;

const isDrawing = (v: unknown): v is Drawing =>
  !!v && typeof v === 'object' &&
  typeof (v as Drawing).id === 'string' &&
  typeof (v as Drawing).theme === 'string';

const isDrawingArray = (v: unknown): v is Drawing[] =>
  Array.isArray(v) && v.every(isDrawing);

const isStringArray = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === 'string');

const UserDrawingsScreen = () => {
    const [drawings, setDrawings] = useState<Drawing[]>([]);
    const [featuredIds, setFeaturedIds] = useState<string[]>([]);

     //Modal logic
  const [selectedImage, setSelectedImage] = useState<string | null>(null);
  const [modalVisible, setModalVisible] = useState(false);
  const [enlargedBox, setEnlargedBox] = useState<{ w: number; h: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [lastVisible, setLastVisible] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);

    const handleShare = (item: Drawing) => shareDrawing(item);

  const openModal = (imageUri: string) => {
    setSelectedImage(imageUri);
    setModalVisible(true);
  };

  const closeModal = () => {
    setSelectedImage(null);
    setModalVisible(false);
  };

  // Size the enlarged-image card to the drawing's actual aspect ratio so
  // landscape doodles aren't squished into a square card with letterbox bars
  // that look like the picture got cut off.
  useEffect(() => {
    if (!selectedImage) {
      setEnlargedBox(null);
      return;
    }
    Image.getSize(
      selectedImage,
      (w, h) => {
        const win = Dimensions.get('window');
        const maxW = Math.min(win.width * 0.92, 700);
        const maxH = Math.min(win.height * 0.82, 900);
        const aspect = w / h;
        let displayW = maxW;
        let displayH = displayW / aspect;
        if (displayH > maxH) {
          displayH = maxH;
          displayW = displayH * aspect;
        }
        setEnlargedBox({ w: displayW, h: displayH });
      },
      () => {
        const side = Math.min(Dimensions.get('window').width * 0.92, 600);
        setEnlargedBox({ w: side, h: side });
      }
    );
  }, [selectedImage]);


  const fetchData = async () => {
    try {
      const user = auth.currentUser;
      if (!user) return;

      const first = query(
        collection(db, "drawings"),
        where("userId", "==", user.uid),
        orderBy("date", "desc"),
        limit(5)
      );

      const querySnapshot = await getDocs(first);

      if (querySnapshot.empty) {
        setDrawings([]);
        AsyncStorage.setItem(userDrawingsCacheKey(user.uid), JSON.stringify([])).catch(() => {});
        return;
      }


      const lastDoc = querySnapshot.docs[querySnapshot.docs.length - 1];
      setLastVisible(lastDoc);

      const drawingsArray: Drawing[] = querySnapshot.docs.map((doc) => {
        const data = doc.data();
        const date = data.date instanceof Timestamp ? data.date.toDate() : "";

        return {
          id: doc.id,
          image: data.image,
          imageUrl: data.imageUrl,
          date,
          theme: data.theme,
        };
      });

      setDrawings(drawingsArray);
      AsyncStorage.setItem(userDrawingsCacheKey(user.uid), JSON.stringify(drawingsArray)).catch(() => {});
    } catch (error) {
    }
  };

  const fetchNextData = async () => {
    if (!lastVisible || loadingMore || drawings.length < 5) return;

    setLoadingMore(true);
    try {
      const user = auth.currentUser;
      if (!user) return;

      const nextQuery = query(
        collection(db, "drawings"),
        where("userId", "==", user.uid),
        orderBy("date", "desc"),
        startAfter(lastVisible),
        limit(5)
      );

      const querySnapshotNext = await getDocs(nextQuery);
      if (!querySnapshotNext.empty) {
        const lastDoc = querySnapshotNext.docs[querySnapshotNext.docs.length - 1];
        setLastVisible(lastDoc);

        const newDrawings: Drawing[] = [];
        querySnapshotNext.forEach((doc) => {
          const data = doc.data();
          const date = data.date instanceof Timestamp ? data.date.toDate() : "";
          newDrawings.push({ id: doc.id, image: data.image, imageUrl: data.imageUrl, date, theme: data.theme });
        });

        setDrawings((prev) => [...prev, ...newDrawings]);
      }
    } catch {
    } finally {
      setLoadingMore(false);
    }
  };


useEffect(() => {
  let cancelled = false;
  (async () => {
    const uid = auth.currentUser?.uid;
    if (uid) {
      try {
        const cached = await AsyncStorage.getItem(userDrawingsCacheKey(uid));
        if (cached && !cancelled) {
          const parsed = JSON.parse(cached);
          if (isDrawingArray(parsed)) {
            setDrawings(parsed);
            setLoading(false);
          }
        }
      } catch {}
    }
    if (!cancelled) {
      await fetchData();
      if (!cancelled) setLoading(false);
    }
  })();
  return () => { cancelled = true; };
}, []);

  // Load which drawings the user has featured on their public profile.
  useEffect(() => {
    let cancelled = false;
    const loadFeatured = async () => {
      const user = auth.currentUser;
      if (!user) return;
      try {
        const cached = await AsyncStorage.getItem(featuredIdsCacheKey(user.uid));
        if (cached && !cancelled) {
          const parsed = JSON.parse(cached);
          if (isStringArray(parsed)) setFeaturedIds(parsed);
        }
      } catch {}
      try {
        const snap = await getDoc(doc(db, 'users', user.uid));
        const ids = snap.exists() ? snap.data().galleryDrawingIds : [];
        const fresh = Array.isArray(ids) ? ids : [];
        if (!cancelled) {
          setFeaturedIds(fresh);
          AsyncStorage.setItem(featuredIdsCacheKey(user.uid), JSON.stringify(fresh)).catch(() => {});
        }
      } catch {}
    };
    loadFeatured();
    return () => { cancelled = true; };
  }, []);

  const toggleFeature = async (id: string) => {
    const isFeatured = featuredIds.includes(id);
    if (!isFeatured && featuredIds.length >= MAX_FEATURED) {
      Alert.alert('Gallery full', `You can feature up to ${MAX_FEATURED} drawings. Remove one first.`);
      return;
    }
    const prev = featuredIds;
    const next = isFeatured
      ? featuredIds.filter((x) => x !== id)
      : [...featuredIds, id];
    setFeaturedIds(next); // optimistic
    const uid = auth.currentUser?.uid;
    if (uid) AsyncStorage.setItem(featuredIdsCacheKey(uid), JSON.stringify(next)).catch(() => {});
    try {
      const setGalleryDrawings = getCallableFunction('setGalleryDrawings');
      await setGalleryDrawings({ drawingIds: next });
    } catch (e: any) {
      setFeaturedIds(prev); // revert on failure
      if (uid) AsyncStorage.setItem(featuredIdsCacheKey(uid), JSON.stringify(prev)).catch(() => {});
      Alert.alert("Couldn't update gallery", e?.message || 'Please try again.');
    }
  };

    const cardWidth = Math.min(Dimensions.get('window').width - 32, 600);

    return (
        <GestureHandlerRootView style={{ flex: 1 }}>
        <View style={styles.container}>
      {loading ? (
          <View style={styles.loaderContainer}>
            <CowLoader size={48} />
          </View>
        ) : drawings.length > 0 ? (
                <FlatList
                    data={drawings}
                    keyExtractor={(item) => item.id}
                    contentContainerStyle={[styles.listContent, { alignItems: 'center' }]}
                    ListHeaderComponent={
                      <View style={{ width: cardWidth, alignSelf: 'center' }}>
                        <FeatureTip
                          tipId="gallery-star-feature"
                          style={{ marginBottom: 12 }}
                          title="Build your gallery"
                          text={`Tap the ★ on any doodle to feature it on your public profile (up to ${MAX_FEATURED}).`}
                        />
                        <Text style={styles.featureHint}>
                          Tap ★ to feature a doodle on your profile · {featuredIds.length}/{MAX_FEATURED}
                        </Text>
                      </View>
                    }
                    renderItem={({ item }) => (
                        <View style={[styles.drawingContainer, { width: cardWidth }]}>
                            <TouchableOpacity onPress={() => openModal(drawingImageUri(item))}>
                                <Image
                                    source={{ uri: drawingImageUri(item) }}
                                    style={[styles.image, { width: cardWidth, height: cardWidth }]}
                                />
                            </TouchableOpacity>
                            <View style={styles.cardFooter}>
                              <Text style={styles.themeText}>{item.theme}</Text>
                              <View style={styles.footerButtons}>
                                <TouchableOpacity
                                  onPress={() => toggleFeature(item.id)}
                                  style={styles.buttonOther}
                                  accessibilityLabel={featuredIds.includes(item.id) ? 'Remove from profile' : 'Feature on profile'}
                                >
                                  <Ionicons
                                    name={featuredIds.includes(item.id) ? 'star' : 'star-outline'}
                                    size={18}
                                    color={featuredIds.includes(item.id) ? colors.navy : colors.textMuted}
                                  />
                                </TouchableOpacity>
                                <TouchableOpacity onPress={() => handleShare(item)} style={styles.buttonOther}>
                                  <Entypo name="share" size={18} color={colors.textMuted} />
                                </TouchableOpacity>
                              </View>
                            </View>
                        </View>
                    )}
                    showsVerticalScrollIndicator={false}
                    onEndReached={fetchNextData}
                    onEndReachedThreshold={0.5}
                    ListFooterComponent={loadingMore ? <CowLoader size={20} /> : null}
                />
            ) : (
                <View style={styles.emptyContainer}>
                  <Text style={styles.emptyTitle}>No drawings yet</Text>
                  <Text style={styles.emptySubtitle}>Head to the Draw tab and create your first doodle!</Text>
                </View>
            )}
        

            <Modal
            visible={modalVisible}
            transparent={true}
            animationType="fade"
            onRequestClose={closeModal} 
            >

              <TouchableWithoutFeedback onPress={closeModal}>
                  <View style={styles.modalBackground}>
                    {selectedImage && enlargedBox && (
                      <Image
                        source={{ uri: selectedImage }}
                        style={[styles.enlargedImage, { width: enlargedBox.w, height: enlargedBox.h }]}
                        resizeMode="contain"
                      />
                    )}
                  </View>
                </TouchableWithoutFeedback>
              </Modal>
            </View>
            </GestureHandlerRootView>
    );
};

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.surfaceAlt },
    loaderContainer: { flex: 1, justifyContent: 'center', alignItems: 'center' },
    listContent: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 24 },
    drawingContainer: {
        marginBottom: 20,
        backgroundColor: colors.surface,
        borderRadius: 16,
        overflow: 'hidden',
        shadowColor: colors.shadow,
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.08,
        shadowRadius: 8,
        elevation: 3,
    },
    image: { resizeMode: 'contain' },
    cardFooter: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        paddingHorizontal: 14,
        paddingVertical: 12,
    },
    themeText: {
        fontFamily: 'Poppins_700Bold',
        fontSize: 14,
        color: colors.textSecondary,
        flex: 1,
    },
    footerButtons: {
        flexDirection: 'row',
        gap: 8,
    },
    buttonOther: {
        padding: 8,
        borderRadius: 8,
        backgroundColor: colors.surfaceMuted,
    },
    featureHint: {
        fontFamily: 'Poppins_400Regular',
        fontSize: 12,
        color: colors.textMuted,
        textAlign: 'center',
        marginBottom: 12,
        paddingHorizontal: 24,
    },
    emptyContainer: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        paddingHorizontal: 32,
    },
    emptyTitle: {
        fontFamily: 'Poppins_700Bold',
        fontSize: 18,
        color: colors.textPrimary,
        marginBottom: 8,
    },
    emptySubtitle: {
        fontFamily: 'Poppins_400Regular',
        fontSize: 14,
        color: colors.textMuted,
        textAlign: 'center',
        lineHeight: 22,
    },
    modalBackground: {
        flex: 1,
        backgroundColor: colors.scrim85,
        justifyContent: 'center',
        alignItems: 'center',
    },
    enlargedImage: {
        backgroundColor: colors.surface,
        borderRadius: 12,
    },
});

export default UserDrawingsScreen;