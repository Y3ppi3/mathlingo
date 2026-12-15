// src/components/ui/UserAvatar.tsx
import React, { useState } from 'react';

interface UserAvatarProps {
    username: string;
    // null/undefined — аватар не выбран, показываем инициал.
    avatarId?: number | null;
    size?: 'sm' | 'md' | 'lg';
    onClick?: () => void;
}

const COLORS = [
    'bg-blue-500', 'bg-green-500', 'bg-yellow-500',
    'bg-red-500', 'bg-purple-500', 'bg-pink-500',
    'bg-indigo-500', 'bg-teal-500'
];

const getColor = (name: string) => {
    if (!name) return 'bg-gray-500';
    const index = name.split('').reduce((acc, char) => acc + char.charCodeAt(0), 0) % COLORS.length;
    return COLORS[index];
};

const getAvatarUrl = (id: number) => `/avatars/${id}.png`;

const SIZE_CLASSES = {
    sm: 'w-8 h-8 text-xs',
    md: 'w-10 h-10 text-sm',
    lg: 'w-16 h-16 text-lg',
};

const UserAvatar: React.FC<UserAvatarProps> = ({
    username = '',
    avatarId,
    size = 'md',
    onClick
}) => {
    // id аватара, картинка которого не загрузилась. Привязка к id, а не
    // булев флаг: при смене аватара (или пользователя) новая картинка
    // пробуется заново без отдельного эффекта-сброса.
    const [failedId, setFailedId] = useState<number | null>(null);
    const showImage = !!avatarId && failedId !== avatarId;

    const initial = username ? username.charAt(0).toUpperCase() : '?';

    return (
        <div
            className={`${SIZE_CLASSES[size]} rounded-full flex items-center justify-center text-white font-medium cursor-pointer ${
                showImage ? '' : getColor(username)
            }`}
            onClick={onClick}
        >
            {showImage ? (
                <img
                    src={getAvatarUrl(avatarId)}
                    alt={username}
                    className="w-full h-full rounded-full object-cover"
                    onError={() => setFailedId(avatarId)}
                />
            ) : (
                initial
            )}
        </div>
    );
};

export default UserAvatar;
