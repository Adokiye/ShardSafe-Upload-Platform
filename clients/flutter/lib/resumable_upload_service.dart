import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

const uploadsApiBaseUrl = String.fromEnvironment(
  'UPLOADS_API_BASE_URL',
  defaultValue: 'http://localhost:3000',
);

const _storageKeyPrefix = 'resumable_upload:';

class UploadSessionSummary {
  UploadSessionSummary({
    required this.sessionId,
    required this.uploadId,
    required this.partSize,
    required this.bucket,
    required this.key,
    Map<int, UploadedPart>? parts,
  }) : parts = parts ?? <int, UploadedPart>{};

  factory UploadSessionSummary.fromJson(Map<String, dynamic> json) {
    return UploadSessionSummary(
      sessionId: json['sessionId'] as String,
      uploadId: json['uploadId'] as String,
      partSize: json['partSize'] as int,
      bucket: json['bucket'] as String,
      key: json['key'] as String,
      parts: (json['parts'] as Map<String, dynamic>?)?.map(
        (key, value) => MapEntry(int.parse(key), UploadedPart.fromJson(value)),
      ),
    );
  }

  final String sessionId;
  final String uploadId;
  final int partSize;
  final String bucket;
  final String key;
  final Map<int, UploadedPart> parts;

  Map<String, dynamic> toJson() => {
        'sessionId': sessionId,
        'uploadId': uploadId,
        'partSize': partSize,
        'bucket': bucket,
        'key': key,
        'parts': parts.map((key, value) => MapEntry(key.toString(), value.toJson())),
      };
}

class UploadedPart {
  UploadedPart({
    required this.partNumber,
    required this.etag,
    required this.size,
  });

  factory UploadedPart.fromJson(Map<String, dynamic> json) => UploadedPart(
        partNumber: json['partNumber'] as int,
        etag: json['etag'] as String,
        size: json['size'] as int,
      );

  final int partNumber;
  final String etag;
  final int size;

  Map<String, dynamic> toJson() => {
        'partNumber': partNumber,
        'etag': etag,
        'size': size,
      };
}

class ProcessedAsset {
  ProcessedAsset({
    required this.location,
    this.encryption,
  });

  factory ProcessedAsset.fromJson(Map<String, dynamic> json) => ProcessedAsset(
        location: json['processedLocation'] as String,
        encryption: json['encryption'] as Map<String, dynamic>?,
      );

  final String location;
  final Map<String, dynamic>? encryption;
}

class UploadProgress {
  UploadProgress({
    required this.totalBytes,
    required this.uploadedBytes,
    required this.status,
    this.asset,
  });

  final int totalBytes;
  final int uploadedBytes;
  final String status;
  final ProcessedAsset? asset;
}

class ResumableUploadService {
  ResumableUploadService({http.Client? client, SharedPreferences? preferences})
      : _client = client ?? http.Client(),
        _preferencesFuture = preferences != null
            ? Future.value(preferences)
            : SharedPreferences.getInstance();

  final http.Client _client;
  final Future<SharedPreferences> _preferencesFuture;

  Future<UploadProgress> uploadFile(
    File file, {
    void Function(UploadProgress progress)? onProgress,
    int concurrency = 3,
  }) async {
    final prefs = await _preferencesFuture;
    final storageKey = _storageKey(file);
    UploadSessionSummary? session;

    if (prefs.containsKey(storageKey)) {
      final raw = prefs.getString(storageKey);
      if (raw != null) {
        session = UploadSessionSummary.fromJson(json.decode(raw));
      }
    }

    session ??= await _initiateUpload(file);
    await prefs.setString(storageKey, json.encode(session.toJson()));

    final totalBytes = await file.length();
    var uploaded = session.parts.values.fold<int>(0, (sum, part) => sum + part.size);
    onProgress?.call(UploadProgress(
      totalBytes: totalBytes,
      uploadedBytes: uploaded,
      status: 'uploading',
    ));

    final outstandingParts = _planParts(totalBytes, session.partSize, session.parts.keys.toList());
    final queue = List<int>.from(outstandingParts);
    final controllers = <Future<void>>[];

    Future<void> worker() async {
      while (queue.isNotEmpty) {
        final partNumber = queue.removeAt(0);
        final part = await _uploadSinglePart(file, session!, partNumber);
        session!.parts[part.partNumber] = part;
        uploaded += part.size;
        await prefs.setString(storageKey, json.encode(session!.toJson()));
        onProgress?.call(UploadProgress(
          totalBytes: totalBytes,
          uploadedBytes: uploaded,
          status: 'uploading',
        ));
      }
    }

    for (var i = 0; i < concurrency; i++) {
      controllers.add(worker());
    }
    await Future.wait(controllers);

    onProgress?.call(UploadProgress(
      totalBytes: totalBytes,
      uploadedBytes: uploaded,
      status: 'processing',
    ));

    final asset = await _completeUpload(session!);
    await prefs.remove(storageKey);
    final finalProgress = UploadProgress(
      totalBytes: totalBytes,
      uploadedBytes: totalBytes,
      status: 'ready',
      asset: asset,
    );
    onProgress?.call(finalProgress);
    return finalProgress;
  }

  Future<UploadSessionSummary> _initiateUpload(File file) async {
    final response = await _client.post(
      Uri.parse('$uploadsApiBaseUrl/uploads/sessions'),
      headers: {'Content-Type': 'application/json'},
      body: json.encode({
        'fileName': file.uri.pathSegments.last,
        'fileSize': await file.length(),
        'mimeType': _mimeType(file),
      }),
    );
    if (response.statusCode >= 400) {
      throw Exception('Failed to initiate upload: ${response.body}');
    }
    final jsonBody = json.decode(response.body) as Map<String, dynamic>;
    return UploadSessionSummary(
      sessionId: jsonBody['sessionId'] as String,
      uploadId: jsonBody['uploadId'] as String,
      partSize: jsonBody['partSize'] as int,
      bucket: jsonBody['bucket'] as String,
      key: jsonBody['key'] as String,
    );
  }

  Future<UploadedPart> _uploadSinglePart(
    File file,
    UploadSessionSummary session,
    int partNumber,
  ) async {
    final start = (partNumber - 1) * session.partSize;
    final end = start + session.partSize;
    final chunk = await file.openRead(start, end).reduce<List<int>>(
      (previous, element) => previous..addAll(element),
    );
    final presign = await _client.post(
      Uri.parse('$uploadsApiBaseUrl/uploads/sessions/${session.sessionId}/parts'),
      headers: {'Content-Type': 'application/json'},
      body: json.encode({'partNumber': partNumber}),
    );
    if (presign.statusCode >= 400) {
      throw Exception('Failed to request part URL: ${presign.body}');
    }
    final payload = json.decode(presign.body) as Map<String, dynamic>;
    final url = payload['url'] as String;
    final headers = (payload['headers'] as Map<String, dynamic>? ?? {})
        .map((key, value) => MapEntry(key, value.toString()));

    final put = await _client.put(Uri.parse(url), headers: headers, body: chunk);
    if (put.statusCode >= 400) {
      throw Exception('Failed to upload part $partNumber: ${put.body}');
    }
    final etag = put.headers['etag']?.replaceAll('"', '') ?? partNumber.toString();
    return UploadedPart(partNumber: partNumber, etag: etag, size: chunk.length);
  }

  Future<ProcessedAsset> _completeUpload(UploadSessionSummary session) async {
    final parts = session.parts.values
        .map((part) => {
              'partNumber': part.partNumber,
              'etag': part.etag,
              'size': part.size,
            })
        .toList();
    final response = await _client.post(
      Uri.parse('$uploadsApiBaseUrl/uploads/sessions/${session.sessionId}/complete'),
      headers: {'Content-Type': 'application/json'},
      body: json.encode({'parts': parts}),
    );
    if (response.statusCode >= 400) {
      throw Exception('Failed to complete upload: ${response.body}');
    }

    Future<ProcessedAsset> pollStatus() async {
      final status = await _client.get(
        Uri.parse('$uploadsApiBaseUrl/uploads/sessions/${session.sessionId}'),
      );
      if (status.statusCode >= 400) {
        throw Exception('Failed to poll upload status: ${status.body}');
      }
      final jsonBody = json.decode(status.body) as Map<String, dynamic>;
      if (jsonBody['status'] == 'READY') {
        return ProcessedAsset.fromJson(jsonBody);
      }
      await Future<void>.delayed(const Duration(seconds: 2));
      return pollStatus();
    }

    return pollStatus();
  }

  List<int> _planParts(int fileSize, int partSize, List<int> uploadedParts) {
    final totalParts = (fileSize / partSize).ceil();
    final uploadedSet = uploadedParts.toSet();
    final parts = <int>[];
    for (var partNumber = 1; partNumber <= totalParts; partNumber++) {
      if (!uploadedSet.contains(partNumber)) {
        parts.add(partNumber);
      }
    }
    return parts;
  }

  String _storageKey(File file) =>
      '$_storageKeyPrefix${file.uri.pathSegments.last}:${file.lengthSync()}:${file.lastModifiedSync().millisecondsSinceEpoch}';

  String _mimeType(File file) {
    final extension = file.uri.pathSegments.last.split('.').last.toLowerCase();
    switch (extension) {
      case 'jpg':
      case 'jpeg':
        return 'image/jpeg';
      case 'png':
        return 'image/png';
      case 'mp4':
        return 'video/mp4';
      case 'mov':
        return 'video/quicktime';
      default:
        return 'application/octet-stream';
    }
  }
}
