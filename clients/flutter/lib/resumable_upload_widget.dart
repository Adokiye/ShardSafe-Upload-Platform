import 'dart:io';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'resumable_upload_provider.dart';

class ResumableUploadWidget extends ConsumerWidget {
  const ResumableUploadWidget({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final state = ref.watch(uploadControllerProvider);
    final controller = ref.read(uploadControllerProvider.notifier);

    Future<void> pickFile() async {
      final result = await FilePicker.platform.pickFiles();
      final path = result?.files.single.path;
      if (path == null) return;
      await controller.start(File(path));
    }

    return Card(
      elevation: 2,
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(state.file?.path ?? 'No file selected'),
            const SizedBox(height: 8),
            LinearProgressIndicator(
              value: state.totalBytes == 0 ? 0 : state.uploadedBytes / state.totalBytes,
            ),
            const SizedBox(height: 8),
            Text('Status: ${state.status}'),
            if (state.asset != null) ...[
              const SizedBox(height: 8),
              Text('Processed asset: ${state.asset!.location}'),
            ],
            const SizedBox(height: 12),
            Row(
              children: [
                ElevatedButton(
                  onPressed: pickFile,
                  child: const Text('Select file'),
                ),
                const SizedBox(width: 8),
                if (state.status == 'error')
                  TextButton(
                    onPressed: () => controller.reset(),
                    child: const Text('Reset'),
                  ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
