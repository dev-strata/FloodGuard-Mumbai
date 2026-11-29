import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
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
import { submitMobileFloodReport } from '../lib/api';
import {
  enqueueOfflineReport,
  generateClientReportId,
  type QueuedFloodReport,
} from '../lib/offlineCache';

interface ReportHazardScreenProps {
  isDark: boolean;
  offlineMode: boolean;
  queuedReports: QueuedFloodReport[];
  onQueueChanged: () => Promise<void>;
  onRetrySync: () => Promise<void>;
  onReportSubmitted: () => void;
}

const DEPTH_PRESETS = [
  { label: 'Ankle (15 cm)', cm: 15, color: '#F59E0B' },
  { label: 'Bumper (30 cm)', cm: 30, color: '#F97316' },
  { label: 'Waist (50 cm)', cm: 50, color: '#EF4444' },
];

export default function ReportHazardScreen({
  isDark,
  offlineMode,
  queuedReports,
  onQueueChanged,
  onRetrySync,
  onReportSubmitted,
}: ReportHazardScreenProps) {
  const [lat, setLat] = useState(19.0076);
  const [lng, setLng] = useState(72.8424);
  const [gpsStatus, setGpsStatus] = useState('Default: Hindmata, Dadar (Tap GPS to lock)');
  const [locationName, setLocationName] = useState('');
  const [depthCm, setDepthCm] = useState(30);
  const [description, setDescription] = useState('');
  const [vehicleStuck, setVehicleStuck] = useState(false);
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [photoBase64, setPhotoBase64] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const lockGps = async () => {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Location Permission', 'Enable GPS to tag exact Mumbai flood coordinates.');
        return;
      }
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      setLat(pos.coords.latitude);
      setLng(pos.coords.longitude);
      setGpsStatus(
        `GPS Locked: ${pos.coords.latitude.toFixed(4)}, ${pos.coords.longitude.toFixed(4)}`
      );
    } catch {
      Alert.alert('GPS Unavailable', 'Using last selected Mumbai coordinate.');
    }
  };

  const capturePhoto = async () => {
    try {
      const { status } = await ImagePicker.requestCameraPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Camera Permission', 'Camera access lets you attach street flood evidence.');
        return;
      }
      const result = await ImagePicker.launchCameraAsync({
        quality: 0.35,
        base64: true,
      });
      if (!result.canceled && result.assets[0]) {
        setPhotoUri(result.assets[0].uri);
        setPhotoBase64(result.assets[0].base64 || null);
      }
    } catch {
      Alert.alert('Camera Unavailable', 'You can still submit the GPS hazard report.');
    }
  };

  const handleSubmit = async () => {
    setSubmitting(true);
    const clientReportId = generateClientReportId();
    const payload = {
      clientReportId,
      lat,
      lng,
      locationName: locationName.trim() || 'Mumbai Citizen Street Report',
      reportedDepthCm: depthCm,
      description: description.trim() || 'Crowdsourced street waterlogging hazard.',
      vehicleStuck,
      photoBase64,
    };

    try {
      if (offlineMode) {
        throw new Error('Offline mode active');
      }
      await submitMobileFloodReport(payload);
      Alert.alert(
        'Report Submitted',
        'Recorded anonymously as Reported (unverified until corroborated).'
      );
      setLocationName('');
      setDescription('');
      setPhotoUri(null);
      setPhotoBase64(null);
      onReportSubmitted();
    } catch {
      await enqueueOfflineReport(payload);
      await onQueueChanged();
      Alert.alert(
        'Saved to Offline Queue',
        `Queued locally with deduplication ID ${clientReportId.slice(0, 8)}... It will sync automatically when connectivity returns.`
      );
      setLocationName('');
      setDescription('');
      setPhotoUri(null);
      setPhotoBase64(null);
    } finally {
      setSubmitting(false);
    }
  };

  const handleManualSync = async () => {
    setSyncing(true);
    try {
      await onRetrySync();
    } finally {
      setSyncing(false);
    }
  };

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: isDark ? '#020617' : '#F8FAFC' }]}
      contentContainerStyle={styles.content}
    >
      <Text style={[styles.title, { color: isDark ? '#F8FAFC' : '#0F172A' }]}>
        Anonymous Flood Hazard Report
      </Text>
      <Text style={[styles.subtitle, { color: isDark ? '#94A3B8' : '#475569' }]}>
        Zero personal data collected. New submissions enter as Reported until corroborated. If
        offline, reports are queued safely with deduplication IDs.
      </Text>

      {/* Pending Offline Queue Banner */}
      {queuedReports.length > 0 && (
        <View style={styles.queueBox}>
          <View style={styles.queueHeader}>
            <Text style={styles.queueTitle}>
              Pending Offline Queue ({queuedReports.length})
            </Text>
            <TouchableOpacity
              onPress={handleManualSync}
              disabled={syncing}
              style={styles.syncBtn}
            >
              <Text style={styles.syncBtnText}>{syncing ? 'Syncing...' : 'Retry Sync'}</Text>
            </TouchableOpacity>
          </View>
          {queuedReports.slice(0, 4).map((q) => (
            <Text key={q.clientReportId} style={styles.queueItem}>
              • {q.payload.locationName} ({q.payload.reportedDepthCm} cm) • ID{' '}
              {q.clientReportId.slice(0, 8)}
            </Text>
          ))}
        </View>
      )}

      {/* 1-Tap GPS + Camera */}
      <View style={styles.actionRow}>
        <TouchableOpacity onPress={lockGps} style={styles.gpsBtn}>
          <Text style={styles.gpsBtnText}>1-Tap Lock GPS</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={capturePhoto} style={styles.camBtn}>
          <Text style={styles.camBtnText}>{photoUri ? 'Retake Photo' : 'Attach Camera'}</Text>
        </TouchableOpacity>
      </View>

      <Text style={styles.gpsCaption}>{gpsStatus}</Text>

      {photoUri && <Image source={{ uri: photoUri }} style={styles.preview} />}

      <Text style={[styles.label, { color: isDark ? '#CBD5E1' : '#334155' }]}>
        Street / Junction Name
      </Text>
      <TextInput
        value={locationName}
        onChangeText={setLocationName}
        placeholder="e.g. Milan Subway West Entry"
        placeholderTextColor="#64748B"
        style={[
          styles.input,
          {
            backgroundColor: isDark ? '#0F172A' : '#FFFFFF',
            borderColor: isDark ? '#1E293B' : '#CBD5E1',
            color: isDark ? '#F8FAFC' : '#0F172A',
          },
        ]}
      />

      <Text style={[styles.label, { color: isDark ? '#CBD5E1' : '#334155' }]}>
        Observed Water Depth ({depthCm} cm)
      </Text>
      <View style={styles.depthRow}>
        {DEPTH_PRESETS.map((p) => {
          const active = depthCm === p.cm;
          return (
            <TouchableOpacity
              key={p.cm}
              onPress={() => setDepthCm(p.cm)}
              style={[
                styles.depthBtn,
                {
                  borderColor: active ? p.color : isDark ? '#1E293B' : '#CBD5E1',
                  backgroundColor: active
                    ? 'rgba(249, 115, 22, 0.16)'
                    : isDark
                    ? '#0F172A'
                    : '#FFFFFF',
                },
              ]}
            >
              <Text style={[styles.depthLabel, { color: active ? p.color : '#94A3B8' }]}>
                {p.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <Text style={[styles.label, { color: isDark ? '#CBD5E1' : '#334155' }]}>
        Situation Note
      </Text>
      <TextInput
        value={description}
        onChangeText={setDescription}
        placeholder="e.g. Fast current near drain cover, sedans stalled"
        placeholderTextColor="#64748B"
        multiline
        numberOfLines={3}
        style={[
          styles.input,
          styles.textArea,
          {
            backgroundColor: isDark ? '#0F172A' : '#FFFFFF',
            borderColor: isDark ? '#1E293B' : '#CBD5E1',
            color: isDark ? '#F8FAFC' : '#0F172A',
          },
        ]}
      />

      <View style={styles.switchRow}>
        <Text style={[styles.switchLabel, { color: isDark ? '#E2E8F0' : '#1E293B' }]}>
          Vehicles stalled / Road blocked
        </Text>
        <Switch value={vehicleStuck} onValueChange={setVehicleStuck} />
      </View>

      <TouchableOpacity
        onPress={handleSubmit}
        disabled={submitting}
        style={styles.submitBtn}
      >
        {submitting ? (
          <ActivityIndicator color="#020617" />
        ) : (
          <Text style={styles.submitText}>Submit Anonymous Flood Report</Text>
        )}
      </TouchableOpacity>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 18, paddingBottom: 40 },
  title: { fontSize: 20, fontWeight: '800' },
  subtitle: { fontSize: 12, marginTop: 4, lineHeight: 18, marginBottom: 14 },
  queueBox: {
    backgroundColor: 'rgba(245, 158, 11, 0.14)',
    borderColor: 'rgba(245, 158, 11, 0.45)',
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
    marginBottom: 14,
  },
  queueHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  queueTitle: { color: '#FDE68A', fontSize: 12, fontWeight: '700' },
  syncBtn: { backgroundColor: '#38BDF8', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8 },
  syncBtnText: { color: '#020617', fontSize: 11, fontWeight: '800' },
  queueItem: { color: '#FEF3C7', fontSize: 11, marginTop: 2 },
  actionRow: { flexDirection: 'row', gap: 10 },
  gpsBtn: {
    flex: 1,
    backgroundColor: 'rgba(16, 185, 129, 0.18)',
    borderColor: '#10B981',
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  gpsBtnText: { color: '#34D399', fontWeight: '700', fontSize: 13 },
  camBtn: {
    flex: 1,
    backgroundColor: 'rgba(56, 189, 248, 0.16)',
    borderColor: '#38BDF8',
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  camBtnText: { color: '#38BDF8', fontWeight: '700', fontSize: 13 },
  gpsCaption: { color: '#34D399', fontSize: 11, fontWeight: '600', marginTop: 8, marginBottom: 14 },
  preview: { width: '100%', height: 150, borderRadius: 14, marginBottom: 14 },
  label: { fontSize: 12, fontWeight: '700', marginBottom: 6 },
  input: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    marginBottom: 14,
  },
  textArea: { height: 76, textAlignVertical: 'top' },
  depthRow: { flexDirection: 'row', gap: 8, marginBottom: 14 },
  depthBtn: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
  },
  depthLabel: { fontSize: 11, fontWeight: '700' },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 20,
  },
  switchLabel: { fontSize: 13, fontWeight: '600' },
  submitBtn: {
    backgroundColor: '#F59E0B',
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
  },
  submitText: { color: '#020617', fontWeight: '800', fontSize: 14 },
});
