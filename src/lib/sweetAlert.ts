'use client';

import Swal, { type SweetAlertIcon } from 'sweetalert2';

const BASE_CUSTOM_CLASS = {
    popup: 'ld-swal-popup',
    title: 'ld-swal-title',
    htmlContainer: 'ld-swal-text',
    confirmButton: 'ld-swal-confirm',
    cancelButton: 'ld-swal-cancel',
    input: 'ld-swal-input',
    actions: 'ld-swal-actions',
    validationMessage: 'ld-swal-validation',
};

const DANGER_CUSTOM_CLASS = {
    ...BASE_CUSTOM_CLASS,
    confirmButton: 'ld-swal-confirm-danger',
};

const ToastMixin = Swal.mixin({
    toast: true,
    position: 'top-end',
    showConfirmButton: false,
    showCloseButton: true,
    timer: 3400,
    timerProgressBar: true,
    customClass: {
        popup: 'ld-swal-toast',
        title: 'ld-swal-toast-title',
        htmlContainer: 'ld-swal-toast-text',
        timerProgressBar: 'ld-swal-toast-progress',
    },
    didOpen: (toast) => {
        toast.addEventListener('mouseenter', Swal.stopTimer);
        toast.addEventListener('mouseleave', Swal.resumeTimer);
    },
});

export function swalToast(
    icon: SweetAlertIcon,
    title: string,
    text?: string
): void {
    void ToastMixin.fire({
        icon,
        title,
        text,
    });
}

export async function swalAlert(
    icon: SweetAlertIcon,
    title: string,
    text?: string,
    confirmText = 'ตกลง'
): Promise<void> {
    await Swal.fire({
        icon,
        title,
        text,
        confirmButtonText: confirmText,
        buttonsStyling: false,
        customClass: icon === 'error' ? DANGER_CUSTOM_CLASS : BASE_CUSTOM_CLASS,
        backdrop: 'rgba(35, 29, 48, 0.38)',
    });
}

export async function swalConfirm(options: {
    title: string;
    text?: string;
    icon?: SweetAlertIcon;
    confirmText?: string;
    cancelText?: string;
    danger?: boolean;
}): Promise<boolean> {
    const result = await Swal.fire({
        icon: options.icon ?? (options.danger ? 'warning' : 'question'),
        title: options.title,
        text: options.text,
        showCancelButton: true,
        confirmButtonText: options.confirmText ?? 'ยืนยัน',
        cancelButtonText: options.cancelText ?? 'ยกเลิก',
        reverseButtons: true,
        buttonsStyling: false,
        customClass: options.danger ? DANGER_CUSTOM_CLASS : BASE_CUSTOM_CLASS,
        backdrop: 'rgba(35, 29, 48, 0.42)',
    });
    return result.isConfirmed;
}

export async function swalConfirmKeyword(options: {
    title: string;
    text: string;
    keyword: string;
    placeholder?: string;
    confirmText?: string;
    cancelText?: string;
    danger?: boolean;
}): Promise<boolean> {
    const result = await Swal.fire({
        icon: 'warning',
        title: options.title,
        text: options.text,
        input: 'text',
        inputPlaceholder: options.placeholder ?? `พิมพ์ ${options.keyword} เพื่อยืนยัน`,
        inputAttributes: {
            autocomplete: 'off',
            autocapitalize: 'characters',
        },
        showCancelButton: true,
        confirmButtonText: options.confirmText ?? 'ยืนยันดำเนินการ',
        cancelButtonText: options.cancelText ?? 'ยกเลิก',
        reverseButtons: true,
        buttonsStyling: false,
        customClass: options.danger !== false ? DANGER_CUSTOM_CLASS : BASE_CUSTOM_CLASS,
        backdrop: 'rgba(35, 29, 48, 0.45)',
        preConfirm: (value) => {
            if (String(value ?? '').trim() !== options.keyword) {
                Swal.showValidationMessage(`กรุณาพิมพ์คำว่า "${options.keyword}" ให้ถูกต้องเพื่อยืนยัน`);
                return false;
            }
            return true;
        },
    });
    return result.isConfirmed;
}

export async function swalPasswordPrompt(options: {
    title: string;
    text?: string;
    placeholder?: string;
    confirmText?: string;
    cancelText?: string;
}): Promise<string | null> {
    const result = await Swal.fire({
        icon: 'info',
        title: options.title,
        text: options.text,
        input: 'password',
        inputPlaceholder: options.placeholder ?? 'กรอกรหัสผ่าน...',
        inputAttributes: {
            autocomplete: 'off',
            autocapitalize: 'off',
            autocorrect: 'off',
        },
        showCancelButton: true,
        confirmButtonText: options.confirmText ?? 'เข้าสู่เมนู SLA',
        cancelButtonText: options.cancelText ?? 'ยกเลิก',
        reverseButtons: true,
        buttonsStyling: false,
        customClass: BASE_CUSTOM_CLASS,
        backdrop: 'rgba(35, 29, 48, 0.45)',
        preConfirm: (value) => {
            const trimmed = String(value ?? '').trim();
            if (!trimmed) {
                Swal.showValidationMessage('กรุณากรอกรหัสผ่าน');
                return false;
            }
            return trimmed;
        },
    });

    if (!result.isConfirmed || typeof result.value !== 'string') {
        return null;
    }
    return result.value;
}
