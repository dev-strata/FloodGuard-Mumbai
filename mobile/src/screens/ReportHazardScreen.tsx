import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import * as Location from 'expo-location';
import * as ImagePicker from 'expo-image-picker';
import type { HazardType } from '../../../shared/types';
import { URBAN_PALETTE } from '../lib/constants';
import { submitMobileFloodReport } from '../lib/api';
import {
  enqueueOfflineReport,
  generateClientReportId,
  type QueuedFloodReport,
} from '../lib/offlineCache';

interface ReportHazardScreenProps {
  offlineMode: boolean;
  queuedReports: QueuedFloodReport[];
  onQueueChanged: () => Promise<void>;
  onRetrySync: () => Promise<void>;
  onClose: () => void;
  onReportSubmitted: () => void;
}

const HAZARD_CATEGORIES: Array<{ value: HazardType; label: string }> = [
  { value: 'waterlogging', label: 'Waterlogged Road' },
  { value: 'subway_flood', label: 'Subway / Underpass' },
  { value: 'drain_overflow', label: 'Drain Overflow' },
  { value: 'road_closure', label: 'Road Blocked' },
];

const DEPTH_PRESETS = [
  { label: 'Ankle (~15 cm)', cm: 15 },
  { label: 'Bumper (~30 cm)', cm: 30 },
  { label: 'Waist (~50 cm)', cm: 50 },
];

export default function ReportHazardScreen({
  offlineMode,
  queuedReports,
  onQueueChanged,
  onRetrySync,
  onClose,
  onReportSubmitted,
}: ReportHazardScreenProps) {
  const [lat, setLat] = useState(19.0076);
  const [lng, setLng] = useState(72.8424);
  const [gpsStatus, setGpsStatus] = useState('Default: Hindmata, Dadar (Tap GPS to lock)');
  const [locationName, setLocationName] = useState('');
  const [hazardType, setHazardType] = useState<HazardType>('waterlogging');
  const [depthUnknown, setDepthUnknown] = useState(false);
  const [depthCm, setDepthCm] = useState<number | null>(null);
  const [description, setDescription] = useState('');
  const [vehicleStuck, setVehicleStuck] = useState(false);
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [photoBase64, setPhotoBase64] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const lockGps = async () => {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Location Permission', 'Enable GPS to tag exact Mumbai coordinates.');
        return;
      }
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      setLat(pos.coords.latitude);
      setLng(pos.coords.longitude);
      setGpsStatus(`GPS Locked (±${Math.round(pos.coords.accuracy || 15)}m)`);
    } catch {
      Alert.alert('GPS Unavailable', 'Using last selected Mumbai coordinate.');
    }
  };

  const pickPhoto = async (fromGallery: boolean) => {
    try {
      if (fromGallery) {
        const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (perm.status !== 'granted') return;
        const result = await ImagePicker.launchImageLibraryAsync({ quality: 0.35, base64: true });
        if (!result.canceled && result.assets[0]) {
          setPhotoUri(result.assets[0].uri);
          setPhotoBase64(result.assets[0].base64 || null);
        }
      } else {
        const perm = await ImagePicker.requestCameraPermissionsAsync();
        if (perm.status !== 'granted') return;
        const result = await ImagePicker.launchCameraAsync({ quality: 0.35, base64: true });
        if (!result.canceled && result.assets[0]) {
          setPhotoUri(result.assets[0].uri);
          setPhotoBase64(result.assets[0].base64 || null);
        }
      }
    } catch {
      Alert.alert('Photo Unavailable', 'You can submit the report without an attachment.');
    }
  };

  const handleSubmit = async () => {
    const cleanName = locationName.trim();
    if (cleanName.length < 2) {
      Alert.alert('Missing Location', 'Enter a street, subway, or junction name (min 2 chars).');
      return;
    }
    setSubmitting(true);
    const clientReportId = generateClientReportId();
    const isDepthOmitted = depthUnknown || depthCm === null;
    const payload = {
      clientReportId,
      lat,
      lng,
      locationName: cleanName,
      hazardType,
      reportedDepthCm: isDepthOmitted ? undefined : depthCm,
      depthUnknown: isDepthOmitted,
      description: description.trim() || 'Citizen-reported waterlogging hazard.',
      vehicleStuck,
      photoBase64,
    };

    try {
      if (offlineMode) throw new Error('Offline mode active');
      await submitMobileFloodReport(payload);
      Alert.alert('Report Submitted', 'Received anonymously as REPORTED (unverified until corroborated).');
      onReportSubmitted();
    } catch {
      await enqueueOfflineReport(payload);
      await onQueueChanged();
      Alert.alert(
        'Saved on this device — waiting to sync',
        `Queued offline under local ID ${clientReportId.slice(0, 8)}. It will upload automatically when online.`
      );
      onReportSubmitted();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: URBAN_PALETTE.mist }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.topRow}>
          <View>
            <Text style={styles.title}>Report Waterlogging</Text>
            <Text style={styles.subtitle}>Anonymous observation • Enters as Reported</Text>
          </View>
          <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
            <Text style={styles.closeText}>Close</Text>
          </TouchableOpacity>
        </View>

        {queuedReports.length > 0 && (
          <View style={styles.queueBox}>
            <View style={styles.topRow}>
              <Text style={styles.queueTitle}>Waiting to Sync ({queuedReports.length})</Text>
              <TouchableOpacity onPress={onRetrySync} style={styles.syncBtn}>
                <Text style={styles.syncText}>Sync Now</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        <View style={styles.actionRow}>
          <TouchableOpacity onPress={lockGps} style={styles.locBtn}>
            <Text style={styles.locBtnText}>Use GPS Location</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => pickPhoto(false)} style={styles.photoBtn}>
            <Text style={styles.photoBtnText}>Camera</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => pickPhoto(true)} style={styles.photoBtn}>
            <Text style={styles.photoBtnText}>Gallery</Text>
          </TouchableOpacity>
        </View>
        <Text style={styles.gpsCaption}>{gpsStatus}</Text>

        {photoUri && (
          <View style={{ marginBottom: 12 }}>
            <Image source={{ uri: photoUri }} style={styles.preview} />
            <TouchableOpacity
              onPress={() => {
                setPhotoUri(null);
                setPhotoBase64(null);
              }}
            >
              <Text style={{ color: URBAN_PALETTE.coral, fontSize: 12, fontWeight: '700', marginTop: 4 }}>
                Remove Photo
              </Text>
            </TouchableOpacity>
          </View>
        )}

        <Text style={styles.label}>Street / Junction Name *</Text>
        <TextInput
          value={locationName}
          onChangeText={setLocationName}
          placeholder="e.g. Milan Subway West Approach"
          placeholderTextColor={URBAN_PALETTE.textSecondary}
          style={styles.input}
        />

        <Text style={styles.label}>Condition Category</Text>
        <View style={styles.catWrap}>
          {HAZARD_CATEGORIES.map((c) => {
            const active = hazardType === c.value;
            return (
              <TouchableOpacity
                key={c.value}
                onPress={() => setHazardType(c.value)}
                style={[styles.catChip, active && { backgroundColor: URBAN_PALETTE.teal, borderColor: URBAN_PALETTE.teal }]}
              >
                <Text style={[styles.catText, active && { color: '#FFFFFF' }]}>{c.label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <View style={styles.switchRow}>
          <Text style={styles.label}>I don’t know depth</Text>
          <Switch
            value={depthUnknown}
            onValueChange={(val) => {
              setDepthUnknown(val);
              if (val) setDepthCm(null);
            }}
          />
        </View>

        {!depthUnknown && (
          <View style={styles.depthRow}>
            {DEPTH_PRESETS.map((p) => {
              const active = depthCm === p.cm;
              return (
                <TouchableOpacity
                  key={p.cm}
                  onPress={() => setDepthCm(active ? null : p.cm)}
                  style={[styles.depthBtn, active && { borderColor: URBAN_PALETTE.teal, backgroundColor: '#E6F4F4' }]}
                >
                  <Text style={[styles.depthLabel, active && { color: URBAN_PALETTE.teal }]}>{p.label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        )}

        <Text style={styles.label}>Description</Text>
        <TextInput
          value={description}
          onChangeText={setDescription}
          placeholder="Describe lane blockage or visible surface conditions..."
          placeholderTextColor={URBAN_PALETTE.textSecondary}
          multiline
          maxLength={500}
          style={[styles.input, styles.textArea]}
        />

        <View style={styles.switchRow}>
          <Text style={styles.label}>Vehicles stalled / Blocked</Text>
          <Switch value={vehicleStuck} onValueChange={setVehicleStuck} />
        </View>

        <TouchableOpacity onPress={handleSubmit} disabled={submitting} style={styles.submitBtn}>
          {submitting ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <Text style={styles.submitText}>Submit Anonymous Report</Text>
          )}
        </TouchableOpacity>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, paddingBottom: 40 },
  topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  title: { fontSize: 20, fontWeight: '800', color: URBAN_PALETTE.navy },
  subtitle: { fontSize: 12, color: URBAN_PALETTE.textSecondary, marginTop: 2 },
  closeBtn: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 10, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: URBAN_PALETTE.border },
  closeText: { fontSize: 12, fontWeight: '700', color: URBAN_PALETTE.navy },
  queueBox: { backgroundColor: '#FDF5E6', borderColor: '#D69A35', borderWidth: 1, borderRadius: 12, padding: 10, marginBottom: 12 },
  queueTitle: { color: '#85580A', fontSize: 12, fontWeight: '700' },
  syncBtn: { backgroundColor: URBAN_PALETTE.teal, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8 },
  syncText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
  actionRow: { flexDirection: 'row', gap: 8 },
  locBtn: { flex: 1.3, backgroundColor: '#E6F4F4', borderColor: URBAN_PALETTE.teal, borderWidth: 1, borderRadius: 12, paddingVertical: 11, alignItems: 'center' },
  locBtnText: { color: URBAN_PALETTE.teal, fontWeight: '700', fontSize: 12 },
  photoBtn: { flex: 0.9, backgroundColor: '#FFFFFF', borderColor: URBAN_PALETTE.border, borderWidth: 1, borderRadius: 12, paddingVertical: 11, alignItems: 'center' },
  photoBtnText: { color: URBAN_PALETTE.navy, fontWeight: '700', fontSize: 12 },
  gpsCaption: { fontSize: 12, color: URBAN_PALETTE.teal, fontWeight: '600', marginTop: 6, marginBottom: 12 },
  preview: { width: '100%', height: 140, borderRadius: 12 },
  label: { fontSize: 13, fontWeight: '700', color: URBAN_PALETTE.navy, marginBottom: 6 },
  input: { backgroundColor: '#FFFFFF', borderRadius: 12, borderWidth: 1, borderColor: URBAN_PALETTE.border, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, color: URBAN_PALETTE.textMain, marginBottom: 12 },
  textArea: { height: 80, textAlignVertical: 'top' },
  catWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 },
  catChip: { paddingHorizontal: 10, paddingVertical: 7, borderRadius: 10, borderWidth: 1, borderColor: URBAN_PALETTE.border, backgroundColor: '#FFFFFF' },
  catText: { fontSize: 12, fontWeight: '600', color: URBAN_PALETTE.navy },
  depthRow: { flexDirection: 'row', gap: 8, marginBottom: 14 },
  depthBtn: { flex: 1, borderWidth: 1, borderColor: URBAN_PALETTE.border, borderRadius: 10, paddingVertical: 10, alignItems: 'center', backgroundColor: '#FFFFFF' },
  depthLabel: { fontSize: 11, fontWeight: '700', color: URBAN_PALETTE.textSecondary },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  submitBtn: { backgroundColor: URBAN_PALETTE.teal, borderRadius: 14, paddingVertical: 14, alignItems: 'center' },
  submitText: { color: '#FFFFFF', fontWeight: '800', fontSize: 15 },
});
