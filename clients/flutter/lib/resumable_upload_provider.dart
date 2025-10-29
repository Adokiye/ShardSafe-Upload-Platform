import 'dart:io';

import 'package:riverpod/riverpod.dart';

import 'resumable_upload_service.dart';

class UploadState {
  const UploadState({
    this.status = 'idle',
    this.uploadedBytes = 0,
    this.totalBytes = 0,
    this.asset,
    this.error,
    this.file,
  });

  final String status;
  final int uploadedBytes;
  final int totalBytes;
  final ProcessedAsset? asset;
  final Object? error;
  final File? file;

  UploadState copyWith({
    String? status,
    int? uploadedBytes,
    int? totalBytes,
    ProcessedAsset? asset,
    Object? error,
    File? file,
  }) {
    return UploadState(
      status: status ?? this.status,
      uploadedBytes: uploadedBytes ?? this.uploadedBytes,
      totalBytes: totalBytes ?? this.totalBytes,
      asset: asset ?? this.asset,
      error: error,
      file: file ?? this.file,
    );
  }
}

class UploadController extends StateNotifier<UploadState> {
  UploadController(this._service) : super(const UploadState());

  final ResumableUploadService _service;

  Future<void> start(File file) async {
    state = state.copyWith(status: 'initiating', uploadedBytes: 0, totalBytes: file.lengthSync(), error: null, file: file);
    try {
      await _service.uploadFile(
        file,
        onProgress: (progress) {
          state = state.copyWith(
            status: progress.status,
            uploadedBytes: progress.uploadedBytes,
            totalBytes: progress.totalBytes,
            asset: progress.asset ?? state.asset,
          );
        },
      );
    } catch (error, stackTrace) {
      // ignore: avoid_print
      print('Upload failed: $error\n$stackTrace');
      state = state.copyWith(status: 'error', error: error);
    }
  }

  void reset() {
    state = const UploadState();
  }
}

final resumableUploadServiceProvider = Provider<ResumableUploadService>((ref) {
  return ResumableUploadService();
});

final uploadControllerProvider = StateNotifierProvider<UploadController, UploadState>((ref) {
  final service = ref.watch(resumableUploadServiceProvider);
  return UploadController(service);
});
